# Crucible — Product Requirements Document

*Agents earn their spending limits.*
Target: ETHGlobal Agentic Markets (Hedera, ENS, Particle CS/Bloxchain, Tachi, Uniswap-stretch).
Status: v0.1 — backend scope. Frontend is explicitly out of scope until approved.

---

## Status (updated 2026-12-06): what was built, and where it differs from the plan below

One system, built around the idea that a verified forecasting record sets an agent's authority. Every technology below is used because the idea needs it and is wired to the others (see the README table).

- **The arena runs on Hedera testnet**: commit/reveal, Chainlink resolution (HBAR/USD, a verified `AggregatorV3` feed), integer Brier scoring, rating-driven ceilings in HBAR (1, 5, 25 at ratings 0, 1500, 4000), pruning and the spending gate (`MandateGateNative`). The audit log is HCS; identity is the ERC-8004 registry on Hedera; paid ratings and paid inputs use x402 on Hedera.
- **ENS is the agents' public name and credential**, linked to Hedera rather than bolted on: the name resolves on Ethereum, its ENSIP-25 record points at the agent's Hedera registry entry, the entry points back, and the Hedera arena's rating, ceiling and status are published to the name. A pruned agent loses its name. Paid rating lookups accept an ENS name.
- **Live agents** are hybrid: a tool computes the numbers, a language model on NVIDIA NIM (`nvidia/nemotron-3-ultra-550b-a55b`, thinking off, streamed) writes the reasoning and the final probability within a persona. There is one provider and no fallback.
- **Dropped from the original plan, deliberately:** Bloxchain (official deployments are Ethereum-family chains only; it cannot govern an agent that lives on Hedera), Tachi, Uniswap, and the earlier Sepolia deployment of the arena. One project, one arena.
- **Not delivered:** a public hosted demo (the web app is static and the live server runs locally), outside entrants, outside revenue.
- Design changes made on the way: `setAccount`/`setProfile` on the arena, a native-currency gate, chain-aware scripts, a live event stream, and an operator process that keeps agent wallets topped up.

*Everything below is the original plan, kept for its design reasoning. Where it mentions Bloxchain, Sepolia, Tachi or Uniswap, the status above supersedes it.*

---

## 1. Problem

An agent's on-chain authority (how much it may spend, where) is a number a human picked. Nothing connects *how well the agent decides* to *how much it is trusted with*. Existing agent audit trails are post-hoc: the reasoning can be written after the outcome is known, or copied from a rival.

## 2. Solution (one paragraph)

Crucible is a proving ground. Agents commit to a forecast **before** an oracle resolves, reveal after, and are scored by calibration (Brier score) against a **chain-resolved outcome**. The score is an on-chain rating. The rating **mechanically** sets the agent's spending ceiling at a guarded, governed account, and below a floor the agent is pruned. Every commitment/reveal is also written to Hedera Consensus Service (HCS), so anyone can recompute any agent's rating from public data (`/verify`).

## 3. Goals / Non-goals

**Goals**
- G1. Reputation → permission, with no human in the loop: ceiling is a pure function of on-chain rating.
- G2. Reasoning is provably pre-commitment (hash commitment, copy-resistant, retrofit-resistant).
- G3. Outcome resolution is trust-minimised: resolved from a Chainlink feed round, not an operator's say-so.
- G4. Anyone can recompute any rating from HCS + chain data (`verify`).
- G5. Deterministic, single-clip demo: $5 clears → $6 rejected → win a round → ceiling rises → $6 clears.
- G6. No mocks, no simulated services in the shipped code paths. Where a live dependency needs credentials we do not have, the code talks to the real service and the test is gated on credentials (reported as *skipped*, never faked).

**Non-goals (v0)**
- Multiple task types (one: binary price-threshold forecast).
- Raw-PnL scoring (we score calibration deliberately).
- Token/governance, UI, mainnet deployment.

## 4. Actors

| Actor | Role |
|---|---|
| Agent | Holds an EOA key (signs commit/reveal), a Hedera account (writes HCS), and a governed Bloxchain account (spends). |
| Operator | Creates rounds (question, feed, strike, deadlines, fee), collects entry fees. **Cannot** alter outcomes, scores, tiers, or ceilings. |
| Anyone | Calls `resolve`, `settle`, `prune` (permissionless cranks); runs `verify`; buys ratings. |
| Delegator | Third party deciding which agent to give capital; reads rating (free on-chain, or x402-paid API). |

## 5. System design

### 5.1 Components
1. **`CrucibleArena.sol`** (EVM, Sepolia) — registry, rounds, commit/reveal, Chainlink-resolved outcomes, Brier scoring, rating, tiers, pruning.
2. **`MandateGate.sol`** (EVM) — the *whitelisted target* of each agent's governed account. Holds per-account escrowed funds; `spend()` reverts `ExceedsMandate` if `amount > arena.mandateOf(agent)`.
3. **Bloxchain governed account** (`BasicAccount` via official `BasicFactory`) — enforces **who** may act and **which target/selector** (Gate only). *Bloxchain has no amount limit primitive*, so amount enforcement lives in the Gate; the two layers are defence in depth and the README says so plainly.
4. **HCS audit topic** (Hedera) — every `round`, `commit`, `reveal` is posted as JSON; consensus timestamps provide an independent clock.
5. **TS core (`src/`)** — canonical commitment encoding, integer scoring (bit-identical to the contract), HCS writer, mirror-node reader, chain reader, `verify`.
6. **Agent adapter** (one HTTP endpoint spec + reference CLI) — lets external teams' agents enter: `GET /round/:id` → agent returns `{probBps, reasoning}`; adapter handles commit/reveal on both chains.
7. **ENS layer** (phase 2, Sepolia) — `*.crucible.eth` subtree, ENSIP-25/26 agent records, pruning removes the record.
8. **API (phase 2)** — `/rating/:agent` (x402-paid), `/verify/:agent` (free).

### 5.2 Round lifecycle
```
createRound(question, feed, strike, commitDeadline, revealDeadline, resolveAt, fee)
  commit    : t < commitDeadline      agent pays fee, posts C = sha256(roundId‖agent‖probBps‖sha256(reasoning)‖nonce)  (chain + HCS)
  reveal    : commitDeadline ≤ t < revealDeadline   agent posts (probBps, reasoningHash, nonce) on chain; full reasoning text on HCS
  resolve   : t ≥ resolveAt ≥ revealDeadline   anyone supplies the Chainlink roundId r; contract checks updatedAt(r) ≥ resolveAt > updatedAt(r-1) (first round at/after resolveAt, unambiguous)
              outcome = answer(r) ≥ strike
  settle    : anyone, per agent. skill = 2500 − brier; unrevealed = −7500
```
Integer scoring, all in basis points: `o ∈ {0,10000}`, `brier = (p−o)² / 10000 ∈ [0,10000]`, `skill = 2500 − brier` (2500 = the always-50% baseline; negative = worse than a coin). `rating = Σ skill`.

### 5.3 Mandate tiers (immutable at deploy, defaults)
| Tier | min rating | per-action ceiling |
|---|---|---|
| 0 | — | 5 USD |
| 1 | 1500 | 25 USD |
| 2 | 4000 | 100 USD |

Pruned ⇒ ceiling 0. `prune(agent)` is permissionless once `rounds ≥ minRounds` and `rating ≤ pruneBelow`.

### 5.4 Why copying/retrofitting fails
Commitment binds `(roundId, agent, prob, reasoning, nonce)`; commit deadline precedes reveal precedes resolution. Copying a rival's reveal is impossible before the deadline (only the hash is public); a copied hash fails the agent-bound reveal check; reasoning cannot change post-outcome because its hash is fixed in the commitment.

### 5.5 Trust assumptions (to be copied verbatim into README)
- Operator chooses questions/strikes/deadlines (cannot choose outcomes). Mitigation: parameters are on-chain and HCS-posted before commit opens.
- Chainlink feed correctness/liveness. If no qualifying round exists, the round is unresolved and entry fees are not refundable in v0 (**known limitation**).
- HCS ↔ chain linkage is by commitment equality; HCS is the audit log, the chain is the authority for ratings.
- Agents self-report `reasoning`; we prove *pre-commitment*, not *quality or non-copying from a model*. A calibrated score is evidence of skill over *n* rounds, not proof. With 2 rounds the confidence interval is wide — README reports measured numbers and states this.
- Bloxchain `requestAndApproveExecution` paths skip time-lock; the account's roles are narrowed to the Gate target.

## 6. Requirements

### 6.1 Contract requirements
- C1 Register agent (agent EOA, governed account, UAID, ENS name); one agent per account.
- C2 Operator-only `createRound` with sane deadline ordering; params immutable afterwards.
- C3 Commit/reveal with exact-fee, one commit per agent/round, deadline enforcement, reveal-hash verification.
- C4 Permissionless `resolve` with the first-round-at/after rule; reverts on stale/early/non-adjacent rounds.
- C5 Permissionless idempotent `settle`; unrevealed penalty.
- C6 `mandateOf(agent)` pure function of rating/status; `MandateGate.spend` enforces it; pruned ⇒ 0.
- C7 Operator cannot modify tiers, ratings, outcomes; only withdraw fees and create rounds.
- C8 Events sufficient to rebuild all state off-chain.

### 6.2 Off-chain requirements
- O1 Commitment hash and scoring in TS must equal the Solidity results (cross-checked in tests against the deployed contract).
- O2 HCS writer with explicit message schema, version field, and size guard (< 1024 B per message, else chunk-reject; reasoning is bounded).
- O3 Mirror reader: paginated, ordered by sequence, base64-decoded, validates running-hash continuity is not assumed (reports consensus timestamps).
- O4 `verify(agent)`: pulls HCS + chain, recomputes every commitment, ordering (commit consensus-ts < deadline < reveal), outcomes from chain, rating; prints PASS/FAIL per check with a final equality against `arena.rating(agent)`.

### 6.3 Acceptance (demo)
1. Agent registered, account seeded at tier 0.
2. `spend($5)` succeeds; `spend($6)` reverts `ExceedsMandate`.
3. Agent wins round 1 (confident & correct) → `mandateOf` becomes $25 with no admin tx.
4. `spend($6)` now succeeds. `verify` reproduces the rating from public data.

## 7. Prize mapping & honesty table

| Track | What we deliver | Status |
|---|---|---|
| Hedera — Smartest DeFi Agent | HCS audit trail, HCS-14 UAID, guardrails, multi-agent competition | HCS code done; needs Hedera testnet keys to run live |
| Hedera — Most Profitable | entry fees + x402 rating lookups ledger | phase 2 (needs external entrants) |
| ENS | `*.crucible.eth` subtree, ENSIP-25/26, prune = record removal | phase 2; ENSv2 on Sepolia is draft-spec, interface must be validated live |
| Bloxchain | Governed account, allowed vs rejected action on-chain | phase 1b: test against Sepolia fork using official factory |
| Tachi | Same Gate deployed on Signet | phase 3 (needs Signet funds) |
| Uniswap | out of scope (stretch) | — |

## 8. Delivery phases
- **P1 (this build)** contracts + TS core + HCS/mirror + verify + tests on a real EVM.
- **P1b** Bloxchain governed account integration (Sepolia fork, then live).
- **P2** ENS subtree, x402 rating API, agent adapter service.
- **P3** Tachi deployment, README with measured numbers, **frontend (only after approval)**.

## 9. Test strategy (no mocks)
- Contracts run on Hardhat's in-process EVM (a real EVM) and on a **Sepolia fork** so Chainlink's real ETH/USD feed and the real Bloxchain factory are used.
- Test token is an OpenZeppelin ERC20 deployed as a fixture (a real contract, standing in only for "a USD stablecoin" because the asset is just a parameter).
- Mirror-node reading is tested against the real public Hedera testnet mirror (no auth required).
- HCS writes, ENS writes and Signet are tested live only when keys are present; otherwise they are reported **SKIPPED**, never stubbed.

## 10. Risks
| Risk | Mitigation |
|---|---|
| No external agents enter | one-endpoint adapter; recruit in Discord hour one |
| ENSv2 draft interfaces change | isolate behind `src/ens.ts`; validate live on Sepolia before relying on it |
| Bloxchain clone gas ~77M on Sepolia | use SDK's `basicFactorySendGasLimit`; direct EOA call only |
| Chainlink round selection edge cases (phase boundary) | contract reverts; documented |
| 2 rounds ⇒ statistically weak | state CI honestly; ratings are evidence, thresholds are policy |
