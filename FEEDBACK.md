# Bloxchain Builder Feedback

Project: Crucible (agents earn their spending limits). Stack used: `@bloxchain/contracts@2.0.0`, `@bloxchain/sdk@2.0.2`,
official `BasicFactory` on Ethereum Sepolia, `viem` 2.58, Node 22, Windows 11.

What we built on Bloxchain: a `BasicAccount` per agent, minted from the official factory, whose only whitelisted target is
our `MandateGate`. The owner signs EIP-712 meta-transactions, the broadcaster executes them. The Gate enforces the *amount*
(an earned ceiling) because Bloxchain gates *who* and *where* but has no amount limit.

Everything below was hit for real while integrating. Reproduction details are in `scripts/bloxchain.mjs`.

## 1. Bug: `ROLES` constants exported by the SDK are double-encoded
`import { ROLES } from "@bloxchain/sdk"` gives `OWNER_ROLE = 0x307862313935...` (66 hex chars of ASCII), i.e. the hex encoding
of the *text* `"0xb19546dff0..."`, not the 32-byte hash. Passing it to `encodeAddFunctionToRole` throws
`AbiEncodingBytesSizeMismatchError: Size of bytes ... (bytes66) does not match expected size (bytes32)`.
Workaround: `keccak256(toBytes("OWNER_ROLE"))`, which equals the real role id. Suggested fix: export the hash itself.

## 2. Gas estimation under-funds the inner call, and the failure is silent
`guardConfigBatchRequestAndApprove` / `roleConfigBatchRequestAndApprove` returned **outer `success`** while the inner
transaction record was `FAILED` with an *empty* result. Cause: the default gas estimate is computed assuming the outer call
succeeds, but the inner `target.call{gas: ...}` needs about 2M gas for the guard batch, so under the 63/64 rule it runs out.
Calling the batch directly with `eth_call` (sender spoofed as the account) succeeded at 2M gas and failed at 1M, which is how we found it.
Fix on our side: pass an explicit outer `gas` (we use 9M / 10M). Suggestions: have the SDK add the inner `gasLimit` plus overhead
to its outer estimate, and consider an `assertInnerCompleted` default in `requestAndApprove*` helpers, because a successful receipt
with a FAILED inner record is easy to miss. `readInnerOutcomes` is great; it should be the documented first step after every write.

## 3. A failing target call is a *successful* transaction by design: please document the pattern for guards
`EngineBlox.executeTransaction` wraps the target in `.call` and records `COMPLETED` / `FAILED`. So when our `MandateGate`
reverts with `ExceedsMandate(6, 5)`, the outer transaction succeeds and the account's record is `FAILED`. This is a fine design,
but for "show a rejected action enforced on-chain" it means integrators need a documented recipe:
decode `TxExecutionResult(txId, result)` against the *target's* ABI. The SDK printed `Inner call reverted with undecodable data 0x81b688ac`
because it only knows Bloxchain errors. A hook such as `readInnerOutcomes(receipt, { extraAbi })` would make this one line.
(Our demo decodes it ourselves: `REJECTED on-chain by MandateGate: ExceedsMandate(6 USDC, 5 USDC)`.)

By contrast, a call to a **non-whitelisted target** reverts the whole transaction with `TargetNotWhitelisted(target, selector)`.
Showing both side by side is a nice demo, and it would help to say so in the docs.

## 4. Misleading `HandlerForSelectorMismatch` text
While the function was not yet registered (because of #2), the role batch failed with
`Handler selector mismatch - schema: 0x00000000, permission: 0xde0df793`. The real problem was a missing schema, not a mismatch.
After registering, the right `handlerForSelectors` for a self-registered selector was `[selector]` itself; `resolveHandlerForSelectors`
returned it correctly, so the helper is good, but an example using it in the role-batch docs would have saved us a round trip.

## 5. Read permissions (not hit directly, noting for docs)
The SDK documents that role-gated views (`getFunctionSchema`, `getFunctionWhitelistTargets`, `getActiveRolePermissions`) need the
`readAs` constructor argument for read-only wrappers. We passed `readAs = owner` from the start, so we did not observe the failure
ourselves; a one-line note in the quick start ("pass `readAs` = any role holder") would still help newcomers.

## 6. Packaging and DX notes
- `@bloxchain/sdk` is ESM-only; from a CommonJS/ts-node project it needs a separate `.mjs` entry. Worked fine, just worth a README line.
- `with { type: "json" }` for `official-deployed-addresses.json` is great.
- Clone gas on Sepolia is 76.7M (matches the documented ~76.7M). `basicFactorySendGasLimit(network)` handled it.
- The guard batch costs ~4.7M gas total, the role batch ~4-5M; comfortable on Sepolia.
- Please publish a tiny end-to-end example (mint, guard batch, role batch, `requestAndApproveExecution` for one custom function).
  We assembled it from `.d.ts` files; a ~60-line example would be the single most valuable docs addition.

## 7. What worked well
Factory minting, `MetaTransactionSigner.signMetaTransactionWithWallet`, the `flowReadiness` idea, `readInnerOutcomes`, and the
clear separation of owner (signs) / broadcaster (executes) made the "agent proposes, rules enforce" story easy to express.

Form completion: to be submitted by the project owner with this repository URL and the link to this file.
