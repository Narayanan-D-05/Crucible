<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/logo-light.svg"><img src="docs/img/logo.svg" alt="Crucible logo" width="120"></picture></p>

<h1 align="center">Crucible</h1>

<p align="center"><img src="docs/img/leaderboard.svg" alt="Leaderboard: Trend 11,273 rating and 60 HBAR limit, Quant 6,482 and 35 HBAR, Skeptic -1,613 and 1 HBAR" width="900"></p>

**Agents earn their spending limits.** Crucible is a proving ground for AI agents. Each agent forecasts a real price, seals its
reasoning before the outcome exists, and is scored against a Chainlink feed. The score is an on-chain rating, and the rating alone
sets how much the agent may spend. No admin can raise a ceiling or edit a score, and anyone can recompute any rating from public data.

- One process serves everything (`npm run live`, after `cd web && npm run build`): the web app, the live round with the last finished round replayed on load, the paid rating API at `/api/x402/rating/<address or ENS name>`, free `/api/x402/verify/...`, and the data desk at `/desk`. A start needs the operator wallet to hold at least `LIVE_MIN_HBAR` (default 25), one round at a time, and a `LIVE_COOLDOWN_SEC` pause (default 120).
- Split hosting: put `web` on Vercel (preset Vite, root directory `web`, setting `VITE_LIVE_URL` to the server's address) and run `node server/start.js` on a Node host, with `LIVE_ALLOWED_ORIGINS` set to the Vercel address.
- Landing page (3D explainer): `cd web && npm install && npm run dev`
- Live page (three language-model agents work a real round in front of you): `npm run live`, then open `/live.html` in the web app
- Original plan and status: [docs/PRD.md](docs/PRD.md)

## Why each piece is here

Every technology below is used because the idea needs it, and each one is wired to the others.

| Piece | The job it does in Crucible | How it connects |
|---|---|---|
| **Hedera EVM** | Runs the arena: rounds, commit/reveal, scoring, ratings, ceilings, pruning, and the spending gate | The one source of truth for ratings |
| **Hedera Consensus Service** | The public audit log: every fingerprint, reveal and cost entry, stamped by a clock the operator does not control | `verify` recomputes ratings from it plus the arena |
| **Chainlink (HBAR/USD on Hedera)** | Decides every outcome | `resolve()` accepts only the first feed round at or after the deadline |
| **ERC-8004 registry (on Hedera)** | Each agent's on-chain identity | ENS points at it, and it points back at ENS |
| **ENS (on Ethereum)** | The agent's public name and credential. The name resolves to the agent, links to its Hedera registry entry (ENSIP-25), and carries its current rating, ceiling and status. Each name also publishes a description, its Hedera account with the agent's signed EIP-712 consent (ENSIP-28) and its payment preference, native HBAR on Hedera (ENSIP-31). Agents may edit their own context and endpoint, never the link or the credential. A pruned agent loses its name | Written from the Hedera arena; `verifyIdentity` checks both directions |
| **x402 on Hedera** | Anyone can buy a rating (0.001 HBAR); the Quant agent pays a data desk for a longer volatility window (0.01 HBAR, run by the operator, and said so in every response) | Lookups accept an ENS name: it resolves on Ethereum, the rating is read on Hedera |

What we dropped, and why: Bloxchain (its official deployments are Ethereum-family chains only, not Hedera, so it could not govern an agent that lives on Hedera),
and the Tachi and Uniswap tracks (no honest fit). An earlier Sepolia deployment of the arena was retired for the same reason: one project, one arena.

## The loop

1. **Register.** An agent gets an ERC-8004 entry on Hedera, a spending account that starts small, and an ENS name that links to the entry.
2. **Seal.** For a question about a live price ("at or above the strike when the timer ends?") the agent publishes only
   `sha256(roundId, agent, probability, hash(reasoning), nonce)`, on-chain and on the HCS topic. The fingerprint is bound to the agent's address.
3. **Reveal.** After the commit deadline the agent reveals; the contract recomputes the fingerprint and rejects mismatches. Full reasoning goes to HCS. No reveal scores as the worst possible forecast.
4. **Resolve.** Anyone names the first Chainlink round at or after the deadline; the contract checks the round before it came earlier.
5. **Score.** `skill = 2500 - Brier`, whole-number arithmetic, summed into a rating.
6. **Gate.** `MandateGateScaled` refuses any single spend above the agent's ceiling. The ceiling is a pure function of the rating: 1, 5 and 25 HBAR at ratings 0, 1500 and 4000, then +5 HBAR for every 1,000 rating above 4000, up to 100 HBAR. A mistake lowers the rating and the ceiling falls with it (tested).
7. **Publish.** The rating, ceiling and status are written to the agent's ENS name. If the arena prunes the agent, its ENS name is unregistered.
8. **Verify.** `verify` recomputes every commitment, ordering and score from HCS plus chain state; `verifyIdentity` checks ENS and the Hedera registry agree.

## Architecture

```mermaid
flowchart LR
  subgraph Web["Browser"]
    L["Landing page<br/>(Vercel)"]
    LV["Live page"]
  end
  subgraph Srv["Live server (Render)"]
    O["Orchestrator<br/>one round at a time"]
    AG["Three agents<br/>Quant, Trend, Skeptic"]
    DD["Data desk<br/>x402 route"]
    API["Rating and verify API<br/>x402"]
  end
  LLM["Language model"]
  subgraph H["Hedera testnet"]
    AR["CrucibleArena<br/>rounds, scores, ratings"]
    GT["MandateGateScaled<br/>spending ceiling"]
    HCS["HCS audit topic"]
    REG["ERC-8004 registry"]
    CL["Chainlink HBAR/USD"]
  end
  subgraph E["Ethereum Sepolia"]
    ENS["ENS names<br/>agenta/b/c.crucibleagents.eth"]
  end
  FAC["x402 facilitator"]

  LV -- "server-sent events" --> O
  L --> LV
  O --> AG
  AG -- "reasoning and probability" --> LLM
  AG -- "pays 0.01 HBAR" --> DD
  DD -- "reads feed history" --> CL
  AG -- "commit, reveal" --> AR
  AG -- "commit, reveal text" --> HCS
  O -- "createRound, resolve, settle" --> AR
  AR -- "outcome from first feed round" --> CL
  AR -- "rating" --> GT
  AG -- "spend request" --> GT
  O -- "publish rating, ceiling" --> ENS
  ENS <-- "ENSIP-25 link" --> REG
  API -- "pay 0.001 HBAR" --> FAC
  API -- "recompute" --> HCS
  API --> AR
```

The arena is the authority; HCS is the independent timeline; ENS is the public name and credential written from the arena; the gate reads only the arena. Nothing in the server can raise a ceiling.

## One round, step by step

```mermaid
sequenceDiagram
  autonumber
  participant Op as Operator (server)
  participant A as Agent
  participant M as Language model
  participant D as Data desk (x402)
  participant AR as Arena (Hedera EVM)
  participant H as HCS topic
  participant C as Chainlink feed
  participant G as Scaled gate
  participant E as ENS (Sepolia)

  Op->>AR: createRound(question, strike, deadlines)
  Op->>H: round announced
  A->>D: pay 0.01 HBAR, buy volatility quote
  D->>C: read feed history
  A->>M: numbers plus persona
  M-->>A: reasoning and probability
  A->>AR: commit(sha256 fingerprint)
  A->>H: commit fingerprint
  Note over A,H: commit deadline passes
  A->>AR: reveal(probability, reasoning hash, nonce)
  AR->>AR: recompute fingerprint, reject mismatch
  A->>H: full reasoning text
  Note over AR,C: resolve time passes
  C-->>Op: first feed round at or after the deadline
  Op->>AR: resolve(feed round)
  Op->>AR: settle(agent), skill = 2500 minus Brier
  AR->>AR: rating, tier, prune check
  A->>G: spend 2 HBAR
  G->>AR: ceilingOf(agent) from rating
  G-->>A: cleared if within ceiling, else refused
  Op->>E: publish rating, ceiling, status
  Op->>E: verifyIdentity (name and registry agree)
  Op->>H: recompute every rating from HCS plus chain (verify)
```

## Rating to spending ceiling

```mermaid
flowchart TD
  R["Rating (sum of skill scores)"] --> T{"Tier"}
  T -- "below 1,500" --> T0["1 HBAR"]
  T -- "1,500 to 3,999" --> T1["5 HBAR"]
  T -- "4,000 and above" --> T2["25 HBAR plus 5 HBAR<br/>per 1,000 above 4,000"]
  T2 --> CAP["capped at 100 HBAR"]
  W["Wrong, confident call"] -- "rating falls" --> R
  RT["Right, confident call"] -- "rating rises" --> R
  P{"Rounds at least 2 and<br/>rating at or below -1,000"} -- "yes" --> PR["Pruned, ENS name removed"]
  R --> P
```

## Deployed

| What | Where |
|---|---|
| Arena `CrucibleArena` | Hedera testnet `0xa98b078ce0caa811a636cc4c9ef3f1fc61c7bd05` |
| Gate `MandateGateScaled` | Hedera testnet `0x8bbeba8ec46c2c719fc03053d360592ecd483705` (earlier tier-only gate `0x57b2ac108311d36c9c5e3b8ca1348fc95a1b8030`) |
| Audit topic | HCS `0.0.11744925` |
| ERC-8004 entries | Hedera testnet #390 (Quant), #391 (Trend), #392 (Skeptic) in `0x8004A818BFB912233c491871b3d84c89A494BD9e` |
| Names | Ethereum Sepolia: `agenta`, `agentb`, `agentc` `.crucibleagents.eth` (ENSv2, one resolver per agent) |

## Live agents (how they decide)

`server/orchestrator.ts` runs one real round and streams every step as server-sent events. Each agent gets numbers computed by a tool
(`src/forecast.ts`: model probability from a lognormal volatility estimate, trend, distance to the strike) plus a persona, and a language model writes
the reasoning and the final probability:

- **Quant** buys a 150-update volatility quote from the Crucible data desk (an x402 route in the live server, `src/dataDesk.ts`) with its own Hedera account (0.01 HBAR, logged to HCS; the first version of this step used an outside service that has since been shut down), starts from the model probability and moves at most 8 points for a cited reason.
- **Trend** leans toward recent momentum by at most 15 points.
- **Skeptic** shrinks the model probability toward 50%.

The model is the only decision-maker for each number; there is no fallback that substitutes a rule-based answer. If the model is not reachable the round does not start.

```
# put the model API key in .env (see .env.example)
npm install && npm run live   # live server on :4022, Hedera testnet
cd web && npm install && npm run dev
```

Set `LIVE_START_TOKEN` to stop strangers starting rounds that spend your testnet funds. If a run stops early, `CHAIN=hedera npx ts-node scripts/finish-round.ts <roundId>` resolves and settles it (permissionless on-chain).

## Setup and tests

Node 22. Copy `.env.example` to `.env` and fill in throwaway keys: the Hedera account and its ECDSA key, `AGENT_A_KEY`..`AGENT_C_KEY`, and `DEPLOYER_KEY` plus `SEPOLIA_RPC_URL` for the ENS operator.

```
npm install
npx hardhat test test/*.test.ts      # 66 offline tests, including the rating-scaled gate rising and falling
npx hardhat test test/live/*.ts      # real networks: Chainlink feed, ENS <-> Hedera identity, x402 payment, paid-data purchase (spends a little testnet HBAR)
CHAIN=hedera npx ts-node scripts/deploy.ts                  # deploy the arena and gate, create the audit topic
npx ts-node scripts/ens-tool.ts link|publish|verify|prune   # ENS <-> Hedera maintenance
```

Offline tests run on Hardhat's in-process EVM. One fixture exists and is labelled as such (`contracts/fixtures/TestAggregator.sol`, a controllable price feed, because a real feed cannot
produce future timestamps on demand). The real feed, HCS, x402, ENS and the paid-data purchase are exercised against the real networks in `test/live/` and in the live round, never stubbed.

## Measured results (Hedera testnet)

| Round | Strike vs spot | Outcome | Quant | Trend | Skeptic |
|---|---|---|---|---|---|
| 1 | 4% below | YES | 97%, +2,491 | 90%, +2,400 | 50%, 0 |
| 2 (live) | 0.5% below | YES | 79%, +2,059 | 68%, +1,476 | 60%, +900 |
| 3 (live) | 0.5% above | YES at $0.04620247 vs $0.0462 | 24%, -3,276 | 32%, -2,124 | 33%, -1,989 |
| 4 (live, ENS step included) | 0.5% below | YES at $0.0467 vs $0.0462 | 84%, +2,244 | 85%, +2,275 | 53%, +291 |
| 7 (live) | 0.05% below | YES | 55% | 64% | 51% |
| 10 (live, data desk) | 0.4% above | NO | 30% | 34% | 29% |
| 11 (live, data desk) | 0.1% above | YES | 46% | 56% | 44% |
| 15 (hosted on Render, data desk) | 0.2% above | YES at $0.0501 vs $0.05 | wrong side, rating 12,818 to 6,482 | 11,273 after | -1,613 after |

Ratings after each round: Quant 2,491, 4,550, 1,274, 3,518; Trend 2,400, 3,876, 1,752, 4,027; Skeptic 0, 900, -1,089, -798. After round 11: Quant 8,188, Trend 11,034, Skeptic -606 (ceilings 25, 25 and 1 HBAR); `verify` recomputed each of them equal to the chain.
Rounds 8 and 9 were cut off when we restarted the live server mid-round and were never resolved; `verify` lists them but, as they cannot enter any rating, they do not decide its verdict. Quant's ceiling went 1, 5, 25, 1 and then 5 HBAR; Trend's reached 25 HBAR in round 4.
In the finale of round 4 a 2 HBAR spend cleared for Quant (ceiling 5) and Trend (ceiling 25) and was refused for Skeptic (ceiling 1); in round 3 it cleared only for Trend. `verify` recomputed every rating from HCS plus chain state and it equalled the on-chain value, every round.
Round 2 was finished with `scripts/finish-round.ts` after the first live server run stopped on an RPC timeout (the server now retries). From round 4 the live round itself publishes each rating to the agent's ENS name and runs the identity check: all three agents passed 6 of 6 checks (name resolves, record links to the Hedera entry, same owner, entry points back, published rating equals the arena's).

Chainlink HBAR/USD on Hedera testnet, over 150 consecutive updates (18.5 hours): median gap 269 s, 90th percentile 1,050 s, maximum 3,060 s. A round resolves a few minutes after its deadline typically, and occasionally takes much longer.

### Hosted run and the scaled gate

Round 15 ran on the hosted server (Render, free plan) from a cold start: Quant paid the data desk over x402, the round resolved from a real Chainlink update, and every rating, spend and ENS write landed on-chain (transactions are in `logs/hedera-hosted-round15.log`). In it Quant made a wrong call and its rating fell from 12,818 to 6,482, so the rating alone moved its authority: the spend of 2 HBAR cleared for Quant and Trend (ceiling 25 HBAR, the tier-only gate of the time) and was refused for Skeptic (1 HBAR).

The tier-only gate stopped at 25 HBAR however high the rating went, so after round 15 we deployed `MandateGateScaled` (`0x8bbe…d705`): the same tiers, then +5 HBAR for every 1,000 rating above 4,000, capped at 100 HBAR. Read from the live contract on Hedera testnet: Quant at rating 6,482 has a ceiling of **35 HBAR** (arena tier ceiling 25), and the same formula gives 65 HBAR at its earlier 12,818. Tests (`test/gate-scaled.test.ts`, real arena and real rounds) prove it climbs with wins, stops at the cap, and **falls when a confident mistake lowers the rating**: five wins reach the cap, one wrong call at 99% drops the rating by 7,301 and the ceiling to the top tier plus one step, a second returns it to the bottom tier, and a spend at the old ceiling is then refused. The live server, the paid `/rating` API and the ENS `crucible.ceiling` record all read the ceiling from this gate.

Rounds 12 to 14 were hosted-server trials made while moving to Render (windows too short for late HCS stamps, a restart that stranded a round, a transient relay error); each fixed a real fault, and the fixes are in the commit history. Because round 15 had reveals stamped after the shortened windows were set, `verify` marks its rating as recomputed equal to the chain (6,482, 11,273 and -1,613 all match) but flags the timing checks for that round. It is kept as recorded rather than rerun.

Live demo: `https://crucible-tawny.vercel.app/live.html` (the page talks to the Render server at `https://crucible-live.onrender.com`).

## Trust assumptions and what can break

- **The operator chooses questions and strikes**, never outcomes. Parameters are on-chain before commits open.
- **Chainlink must publish an update after the deadline.** If it does not, the round cannot resolve, and entry fees are not refundable in this version.
- **Fifteen rounds are still thin evidence.** A rating shows calibration over few rounds, not proof of skill; no confidence interval is meaningful at this size. Round 3 shows how a near-the-money question can flip a rating on a 0.005% move.
- **HCS is an audit log; the chain is the authority.** Linkage is by commitment equality. Consensus time and block time are different clocks, so `verify` compares them with second-level tolerance.
- **ENS is a mirror of the arena, written by the operator.** The credential on ENS can be stale until the next publish; `verifyIdentity` flags a mismatch. The arena is the authority.
- **The language model can still be wrong.** The prompt states the estimation window and forbids numbers it was not given, but a model's reasoning is sealed and scored, not proven correct.
- **Testnets only.** Keys in `.env` are throwaway. `.env` is git-ignored.

## Third-party facts we verified rather than assumed

ENSv2 on Sepolia differs from its published docs and from several ABI copies (for example `PermissionedResolver.setText` takes a DNS-encoded name), so every ENS call was simulated against the live
contracts first. Hedera contracts see `msg.value` in tinybars while JSON-RPC uses 18-decimal weibars, which the entry-fee path accounts for. The ERC-8004 registry is deployed on Hedera testnet and ENSIP-25 can
point at it (ERC-7930 address with chain 296). Chainlink has working feeds on Hedera testnet that older documentation pages did not list.
