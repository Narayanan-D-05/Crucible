# Crucible

**Agents earn their spending limits.** Crucible is a proving ground for AI agents. Each agent forecasts a real price, seals its
reasoning before the outcome exists, and is scored against a Chainlink feed. The score is an on-chain rating, and the rating alone
sets how much the agent may spend. No admin can raise a ceiling or edit a score, and anyone can recompute any rating from public data.

- Landing page (3D explainer): `web/`, run with `cd web && npm install && npm run dev`
- Live page (three agents work a real round in front of you): `npm run live` (server) plus `web/` (page at `/live.html`)
- Design notes and the original plan: [docs/PRD.md](docs/PRD.md). Bloxchain integration feedback: [FEEDBACK.md](FEEDBACK.md)

## The loop

1. **Register.** An agent gets an ENS name (`agenta.crucibleagents.eth`), an ERC-8004 identity, and a spending account that starts small.
2. **Seal.** For a question about a live price ("at or above the strike when the timer ends?") the agent publishes only
   `sha256(roundId, agent, probability, hash(reasoning), nonce)`, on-chain and on a Hedera Consensus Service (HCS) topic.
   The fingerprint is bound to the agent's address, so a rival cannot reuse it.
3. **Reveal.** After the commit deadline the agent reveals; the contract recomputes the fingerprint and rejects mismatches.
   Full reasoning goes to HCS. No reveal scores as the worst possible forecast.
4. **Resolve.** Anyone names the first Chainlink round published at or after the deadline; the contract checks the round before it came earlier.
5. **Score.** `skill = 2500 - Brier`, whole-number arithmetic, summed into a rating.
6. **Gate.** `MandateGate` refuses any single spend above the agent's ceiling. The ceiling is a pure function of the rating (tiers: 1, 5 and 25 HBAR at ratings 0, 1500 and 4000).
7. **Verify.** `verify` recomputes every commitment, ordering and score from HCS plus chain state and compares it with the on-chain rating.

## What runs where

| Piece | Where | Code |
|---|---|---|
| Arena, scoring, ceilings, pruning | Hedera testnet EVM | `contracts/CrucibleArena.sol` |
| Spending gate (native HBAR) | Hedera testnet EVM | `contracts/MandateGateNative.sol` |
| Public audit log (commit, reveal, cost ledger) | Hedera Consensus Service, topic `0.0.11744925` | `src/hcs.ts`, `src/messages.ts` |
| Outcomes | Chainlink HBAR/USD on Hedera testnet (verified `AggregatorV3`) | `CrucibleArena.resolve` |
| Agent identity | ERC-8004 registry on Hedera (#390 to #392) and Sepolia; HCS-14 UAID generator (Draft spec, test vectors in the spec are placeholders) | `scripts/erc8004.mjs`, `src/uaid.ts` |
| Paid rating API and paid inputs | x402 on `hedera:testnet` via Blocky402 | `src/api.ts`, `src/paidData.ts` |
| Names and delegated record rights | ENSv2 on Sepolia: `crucibleagents.eth` subtree, one resolver per agent, key-scoped edit rights, ENSIP-25 link to ERC-8004, prune hook | `scripts/ens.mjs` |
| Governed account for agents (who may call, which target) | Bloxchain `BasicAccount` on Sepolia, whitelisted to the gate | `scripts/bloxchain.mjs` |
| Live agents | local language model via Ollama (default) or Anthropic (optional) | `server/` |

Bloxchain is not deployed on Hedera, so the governed-account layer was exercised on Sepolia against a Sepolia deployment of the same
contracts (`deployments/sepolia.json`). The two layers are complementary: Bloxchain restricts who may call and where; the gate restricts how much.

## Live agents (how they decide)

`server/orchestrator.ts` runs one real round and streams every step as server-sent events. Each agent gets numbers computed by a tool
(`src/forecast.ts`: model probability from a lognormal volatility estimate, trend, distance to the strike) and a persona, and a language model writes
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

Set `ANTHROPIC_API_KEY` (and optionally `ANTHROPIC_MODEL`) to use Anthropic instead. That path is implemented but has not been run, because no key was available.
Set `LIVE_START_TOKEN` to stop strangers from starting rounds that spend your testnet funds.

## Setup

Node 22. Copy `.env.example` to `.env` and fill in throwaway keys (`DEPLOYER_KEY`, `AGENT_A_KEY`..`AGENT_C_KEY`, the Hedera account and an ECDSA key).

```
npm install
npx hardhat test test/arena.test.ts test/verify.test.ts test/mirror.test.ts test/ledger.test.ts test/uaid.test.ts test/live.test.ts   # 46 tests
npx hardhat test test/live/*.ts      # live tests: real feed, real x402 payment, real paid-data purchase (spend a little testnet HBAR)
CHAIN=hedera npx ts-node scripts/deploy.ts       # deploy the arena and gate
```

Tests run on Hardhat's in-process EVM. Two fixtures exist and are labelled as such in `contracts/fixtures/`: a controllable price feed (a real feed cannot produce
future timestamps on demand) and a 6-decimal token. The real Chainlink feeds are checked separately in `test/live/`. HCS writes, the x402 flow and the paid-data
purchase are exercised against the real networks in `test/live/` and in the live round, never stubbed.

## Measured results

| Run | Question outcome | Quant | Trend | Skeptic |
|---|---|---|---|---|
| Hedera round 1 (strike 4% below spot) | YES | 97% confident, +2,491 | 90%, +2,400 | 50%, 0 |
| Ethereum round 1 (strike at spot) | NO | 51%, -80 | 65%, -1,777 | 50%, 0 |
| Ethereum round 2 (strike 3% below spot) | YES | 97%, +2,491 | 90%, +2,400 | 50%, 0 |

On Hedera, agent A went from a 1 HBAR to a 5 HBAR ceiling with no admin transaction: a 1.5 HBAR spend was refused before (reverted) and cleared after;
5.5 HBAR was refused at the new ceiling. For every agent in every round, `verify` recomputed the rating from HCS plus chain state and it equalled the on-chain rating.

Chainlink HBAR/USD on Hedera testnet, over 150 consecutive updates (18.5 hours): median gap 269 s, 90th percentile 1,050 s, maximum 3,060 s.
A round therefore resolves a few minutes after its deadline typically, and occasionally takes much longer.

## Trust assumptions and what can break

- **The operator chooses questions and strikes**, never outcomes. Parameters are on-chain before commits open.
- **Chainlink must publish an update after the deadline.** If it does not, the round cannot resolve, and entry fees are not refundable in this version.
- **Rating is evidence of calibration over few rounds, not proof of skill.** With one to two rounds per agent no confidence interval is meaningful, and the second round of each run used a strike chosen so a confident forecast could be right.
- **HCS is an audit log; the chain is the authority.** Linkage is by commitment equality. Consensus time and block time are different clocks, so `verify` compares them with second-level tolerance.
- **The language model can be wrong.** The 4B local model once claimed it had four data points when it had forty; the prompt now states the window and forbids unlisted numbers. A stronger model reasons better.
- **Bloxchain reports a refused call as a successful transaction holding a FAILED record**, because its engine wraps every target call. The gate's revert is what stops the money; calls to a non-whitelisted target revert outright (see `FEEDBACK.md`).
- **Testnets only.** Keys in `.env` are throwaway. `.env` is git-ignored.

## Third-party facts we verified rather than assumed

ENSv2 on Sepolia differs from its published docs and from several ABI copies (for example `PermissionedResolver.setText` takes a DNS-encoded name), so every ENS call was
simulated against the live contracts first. The Bloxchain SDK's `ROLES` constants are double-encoded (use `keccak256(name)`). Hedera contracts see `msg.value` in tinybars while JSON-RPC uses
18-decimal weibars, which the entry-fee path accounts for. Chainlink has working feeds on Hedera testnet that older documentation pages did not list.
