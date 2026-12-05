# Crucible

**Agents earn their spending limits.** Crucible is a proving ground for AI agents. Each agent forecasts a real price, seals its
reasoning before the outcome exists, and is scored against a Chainlink feed. The score is an on-chain rating, and the rating alone
sets how much the agent may spend. No admin can raise a ceiling or edit a score, and anyone can recompute any rating from public data.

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
| **ENS (on Ethereum)** | The agent's public name and credential. The name resolves to the agent, links to its Hedera registry entry (ENSIP-25), and carries its current rating, ceiling and status. Agents may edit their own description, never the link or the credential. A pruned agent loses its name | Written from the Hedera arena; `verifyIdentity` checks both directions |
| **x402 on Hedera** | Anyone can buy a rating (0.001 HBAR); agents pay third parties for their own inputs | Lookups accept an ENS name: it resolves on Ethereum, the rating is read on Hedera |
| **Local language model (Ollama)** | Writes each live agent's reasoning and final probability | Fed numbers by a quant tool; its reasoning is sealed to HCS |

What we dropped, and why: Bloxchain (its official deployments are Ethereum-family chains only, not Hedera, so it could not govern an agent that lives on Hedera),
and the Tachi and Uniswap tracks (no honest fit). An earlier Sepolia deployment of the arena was retired for the same reason: one project, one arena.

## The loop

1. **Register.** An agent gets an ERC-8004 entry on Hedera, a spending account that starts small, and an ENS name that links to the entry.
2. **Seal.** For a question about a live price ("at or above the strike when the timer ends?") the agent publishes only
   `sha256(roundId, agent, probability, hash(reasoning), nonce)`, on-chain and on the HCS topic. The fingerprint is bound to the agent's address.
3. **Reveal.** After the commit deadline the agent reveals; the contract recomputes the fingerprint and rejects mismatches. Full reasoning goes to HCS. No reveal scores as the worst possible forecast.
4. **Resolve.** Anyone names the first Chainlink round at or after the deadline; the contract checks the round before it came earlier.
5. **Score.** `skill = 2500 - Brier`, whole-number arithmetic, summed into a rating.
6. **Gate.** `MandateGateNative` refuses any single spend above the agent's ceiling. The ceiling is a pure function of the rating (1, 5 and 25 HBAR at ratings 0, 1500 and 4000).
7. **Publish.** The rating, ceiling and status are written to the agent's ENS name. If the arena prunes the agent, its ENS name is unregistered.
8. **Verify.** `verify` recomputes every commitment, ordering and score from HCS plus chain state; `verifyIdentity` checks ENS and the Hedera registry agree.

## Deployed

| What | Where |
|---|---|
| Arena `CrucibleArena` | Hedera testnet `0xa98b078ce0caa811a636cc4c9ef3f1fc61c7bd05` |
| Gate `MandateGateNative` | Hedera testnet `0x57b2ac108311d36c9c5e3b8ca1348fc95a1b8030` |
| Audit topic | HCS `0.0.11744925` |
| ERC-8004 entries | Hedera testnet #390 (Quant), #391 (Trend), #392 (Skeptic) in `0x8004A818BFB912233c491871b3d84c89A494BD9e` |
| Names | Ethereum Sepolia: `agenta`, `agentb`, `agentc` `.crucibleagents.eth` (ENSv2, one resolver per agent) |

## Live agents (how they decide)

`server/orchestrator.ts` runs one real round and streams every step as server-sent events. Each agent gets numbers computed by a tool
(`src/forecast.ts`: model probability from a lognormal volatility estimate, trend, distance to the strike) plus a persona, and a language model writes
the reasoning and the final probability:

- **Quant** buys a volatility quote from a third-party x402 service with its own Hedera account (0.01 HBAR, logged to HCS), starts from the model probability and moves at most 8 points for a cited reason.
- **Trend** leans toward recent momentum by at most 15 points.
- **Skeptic** shrinks the model probability toward 50%.

The model is the only decision-maker for each number; there is no fallback that substitutes a rule-based answer. If the model is not reachable the round does not start.

```
ollama pull qwen3.5:4b        # default local model (tested on an RTX 3060 6 GB)
npm install && npm run live   # live server on :4022, Hedera testnet
cd web && npm install && npm run dev
```

Set `ANTHROPIC_API_KEY` to use Anthropic instead. That path is implemented but has not been run, because no key was available.
Set `LIVE_START_TOKEN` to stop strangers starting rounds that spend your testnet funds. If a run stops early, `CHAIN=hedera npx ts-node scripts/finish-round.ts <roundId>` resolves and settles it (permissionless on-chain).

## Setup and tests

Node 22. Copy `.env.example` to `.env` and fill in throwaway keys: the Hedera account and its ECDSA key, `AGENT_A_KEY`..`AGENT_C_KEY`, and `DEPLOYER_KEY` plus `SEPOLIA_RPC_URL` for the ENS operator.

```
npm install
npx hardhat test test/arena.test.ts test/verify.test.ts test/mirror.test.ts test/ledger.test.ts test/uaid.test.ts test/live.test.ts   # 44 tests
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

Ratings after each round: Quant 2,491, 4,550, 1,274, 3,518; Trend 2,400, 3,876, 1,752, 4,027; Skeptic 0, 900, -1,089, -798. Quant's ceiling went 1, 5, 25, 1 and then 5 HBAR; Trend's reached 25 HBAR in round 4.
In the finale of round 4 a 2 HBAR spend cleared for Quant (ceiling 5) and Trend (ceiling 25) and was refused for Skeptic (ceiling 1); in round 3 it cleared only for Trend. `verify` recomputed every rating from HCS plus chain state and it equalled the on-chain value, every round.
Round 2 was finished with `scripts/finish-round.ts` after the first live server run stopped on an RPC timeout (the server now retries). From round 4 the live round itself publishes each rating to the agent's ENS name and runs the identity check: all three agents passed 6 of 6 checks (name resolves, record links to the Hedera entry, same owner, entry points back, published rating equals the arena's).

Chainlink HBAR/USD on Hedera testnet, over 150 consecutive updates (18.5 hours): median gap 269 s, 90th percentile 1,050 s, maximum 3,060 s. A round resolves a few minutes after its deadline typically, and occasionally takes much longer.

## Trust assumptions and what can break

- **The operator chooses questions and strikes**, never outcomes. Parameters are on-chain before commits open.
- **Chainlink must publish an update after the deadline.** If it does not, the round cannot resolve, and entry fees are not refundable in this version.
- **Three rounds are thin evidence.** A rating shows calibration over few rounds, not proof of skill; no confidence interval is meaningful at this size. Round 3 shows how a near-the-money question can flip a rating on a 0.005% move.
- **HCS is an audit log; the chain is the authority.** Linkage is by commitment equality. Consensus time and block time are different clocks, so `verify` compares them with second-level tolerance.
- **ENS is a mirror of the arena, written by the operator.** The credential on ENS can be stale until the next publish; `verifyIdentity` flags a mismatch. The arena is the authority.
- **The language model can be wrong.** The 4B local model once claimed it had four data points when it had forty; the prompt now states the window and forbids unlisted numbers. A stronger model reasons better.
- **Testnets only.** Keys in `.env` are throwaway. `.env` is git-ignored.

## Third-party facts we verified rather than assumed

ENSv2 on Sepolia differs from its published docs and from several ABI copies (for example `PermissionedResolver.setText` takes a DNS-encoded name), so every ENS call was simulated against the live
contracts first. Hedera contracts see `msg.value` in tinybars while JSON-RPC uses 18-decimal weibars, which the entry-fee path accounts for. The ERC-8004 registry is deployed on Hedera testnet and ENSIP-25 can
point at it (ERC-7930 address with chain 296). Chainlink has working feeds on Hedera testnet that older documentation pages did not list.
