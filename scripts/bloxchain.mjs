// Bloxchain governed-account setup + guarded action, on Sepolia, using the OFFICIAL factory/definitions.
// Usage: node scripts/bloxchain.mjs <mint|config|spend> [amountUSDC]
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";
import { createPublicClient, createWalletClient, http, encodeAbiParameters, toFunctionSelector, keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import {
  BasicFactory, GuardController, RuntimeRBAC, MetaTransactionSigner, MetaTransactionBuilder, metaTxDeadlineFor,
  resolveOfficialNetwork, assertNetworkIsOfficial, getOfficialBasicMint, basicFactorySendGasLimit,
  guardConfigBatchExecutionParams, roleConfigBatchExecutionParams, resolveHandlerForSelectors,
  encodeRegisterFunction, encodeAddTargetToWhitelist, encodeAddFunctionToRole,
  GuardConfigActionType, RoleConfigActionType, TxAction,
  GUARD_CONTROLLER_OPERATION_TYPES, GUARD_CONTROLLER_FUNCTION_SELECTORS,
  RUNTIME_RBAC_OPERATION_TYPES, RUNTIME_RBAC_FUNCTION_SELECTORS,
  createBitmapFromActions,
} from "@bloxchain/sdk";
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const env = parse(fs.readFileSync(ROOT + ".env"));
const dep = JSON.parse(fs.readFileSync(ROOT + "deployments/sepolia.json", "utf8"));
const norm = (k) => (k.startsWith("0x") ? k : "0x" + k);
const rpc = http(env.SEPOLIA_RPC_URL);
const pub = createPublicClient({ chain: sepolia, transport: rpc });
const acct = (n) => privateKeyToAccount(norm(env[n]));
const wal = (n) => createWalletClient({ account: acct(n), chain: sepolia, transport: rpc });
const owner = acct("BLOX_OWNER_KEY"), broadcaster = acct("BLOX_BROADCASTER_KEY"), recovery = acct("BLOX_RECOVERY_KEY");
const network = resolveOfficialNetwork(official, sepolia.id);
assertNetworkIsOfficial(network);
const defs = official.catalog.contracts;
const GUARD_DEF = defs.GuardControllerDefinitions.address, RBAC_DEF = defs.RuntimeRBACDefinitions.address;
// NOTE: @bloxchain/sdk@2.0.2 exports ROLES as hex-of-ASCII (double encoded); the real role id is keccak256(name).
const ROLES = { OWNER_ROLE: keccak256(toBytes("OWNER_ROLE")), BROADCASTER_ROLE: keccak256(toBytes("BROADCASTER_ROLE")) };
const SPEND_SIG = "spend(address,uint256)";
const SPEND_SEL = toFunctionSelector(SPEND_SIG);
const save = (patch) => { Object.assign(dep, patch); fs.writeFileSync(ROOT + "deployments/sepolia.json", JSON.stringify(dep, null, 2)); };
const stage = process.argv[2];
const ethGas = async () => (await pub.getGasPrice()) * 3n + 1_000_000n; // generous max gas price

async function signedMeta({ target, operationType, execSel, execParams, handlerSel, action, gasLimit }) {
  const guard = new GuardController(pub, wal("BLOX_OWNER_KEY"), dep.bloxAccount, sepolia);
  const txParams = MetaTransactionBuilder.createTxParams(owner.address, target, 0n, gasLimit, operationType, execSel, execParams);
  const duration = await metaTxDeadlineFor(pub, 900);
  const metaParams = await guard.createMetaTxParams(dep.bloxAccount, handlerSel, action, duration, await ethGas(), owner.address);
  const signer = new MetaTransactionSigner(pub, wal("BLOX_OWNER_KEY"), dep.bloxAccount, sepolia);
  const unsigned = await signer.createUnsignedMetaTransactionForNew(txParams, metaParams);
  return signer.signMetaTransactionWithWallet(unsigned);
}
async function report(res, label) {
  const hash = res.hash ?? res;
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`${label}: outer ${rc.status}  https://sepolia.etherscan.io/tx/${hash}  gasUsed=${rc.gasUsed}`);
  const gcr = new GuardController(pub, undefined, dep.bloxAccount, sepolia, owner.address);
  const outcomes = gcr.readInnerOutcomes(rc);
  for (const o of outcomes) console.log(`  inner tx ${o.txId}: ${o.statusName}${o.failure ? " " + o.failure.message : ""}`);
  rc.inner = outcomes;
  return rc;
}

if (stage === "mint") {
  const { factory } = getOfficialBasicMint(network);
  const f = new BasicFactory(pub, wal("BLOX_OWNER_KEY"), factory, sepolia, basicFactorySendGasLimit(network));
  const minted = await f.cloneBlox(
    { initialOwner: owner.address, broadcaster: broadcaster.address, recovery: recovery.address, timeLockPeriodSec: 86_400n },
    { from: owner.address },
  );
  const rc = await minted.wait();
  const account = f.cloneAddressFromReceipt(rc);
  console.log("BasicAccount minted:", account, "gasUsed", rc.gasUsed, `https://sepolia.etherscan.io/address/${account}`);
  save({ bloxAccount: account, bloxFactory: factory });
} else if (stage === "config") {
  const gc = new GuardController(pub, wal("BLOX_BROADCASTER_KEY"), dep.bloxAccount, sepolia);
  // 1) guard batch: register spend(address,uint256) and whitelist the MandateGate as its only target
  const guardActions = [
    { actionType: GuardConfigActionType.REGISTER_FUNCTION,
      data: encodeRegisterFunction(pub, GUARD_DEF, SPEND_SIG, "CRUCIBLE_SPEND", [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE]) },
    { actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(pub, GUARD_DEF, SPEND_SEL, dep.gate) },
  ];
  const guardMeta = await signedMeta({
    target: dep.bloxAccount, operationType: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH,
    execSel: GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
    execParams: guardConfigBatchExecutionParams(pub, GUARD_DEF, guardActions),
    handlerSel: GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_META_SELECTOR,
    action: TxAction.SIGN_META_REQUEST_AND_APPROVE, gasLimit: 4_000_000n,
  });
  if (!dep.guardDone) {
    const rcg = await report(await gc.guardConfigBatchRequestAndApprove(guardMeta, { from: broadcaster.address, gas: 9_000_000n }), "guard batch (register spend + whitelist gate)");
    if (rcg.inner.some((o) => o.statusName !== "COMPLETED")) throw new Error("guard batch inner failure");
    save({ guardDone: true });
  }

  // 2) role batch: OWNER may sign, BROADCASTER may execute, spend() only
  const reader = new GuardController(pub, undefined, dep.bloxAccount, sepolia, owner.address);
  const handlers = await resolveHandlerForSelectors(reader, SPEND_SEL); // read from the registered schema
  console.log("schema handlerForSelectors:", handlers);
  const perm = (actions) => ({ functionSelector: SPEND_SEL, grantedActionsBitmap: createBitmapFromActions(actions), handlerForSelectors: handlers });
  const roleActions = [
    { actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(pub, RBAC_DEF, ROLES.OWNER_ROLE, perm([TxAction.SIGN_META_REQUEST_AND_APPROVE])) },
    { actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(pub, RBAC_DEF, ROLES.BROADCASTER_ROLE, perm([TxAction.EXECUTE_META_REQUEST_AND_APPROVE])) },
  ];
  const roleMeta = await signedMeta({
    target: dep.bloxAccount, operationType: RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH,
    execSel: RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
    execParams: roleConfigBatchExecutionParams(pub, RBAC_DEF, roleActions),
    handlerSel: RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_META_SELECTOR,
    action: TxAction.SIGN_META_REQUEST_AND_APPROVE, gasLimit: 5_000_000n,
  });
  const rbac = new RuntimeRBAC(pub, wal("BLOX_BROADCASTER_KEY"), dep.bloxAccount, sepolia);
  const rcr = await report(await rbac.roleConfigBatchRequestAndApprove(roleMeta, { from: broadcaster.address, gas: 10_000_000n }), "role batch (owner signs / broadcaster executes spend)");
  if (rcr.inner.some((o) => o.statusName !== "COMPLETED")) throw new Error("role batch inner failure");
  save({ bloxConfigured: true });
} else if (stage === "spend" || stage === "spend-bad-target") {
  // spend <usdc> [recipient]            -> through the whitelisted MandateGate (amount enforced by the Gate)
  // spend-bad-target <usdc> [recipient] -> same call aimed at a NON-whitelisted target (Bloxchain itself must revert)
  const amount = BigInt(Math.round(Number(process.argv[3] ?? "5") * 1e6));
  const to = process.argv[4] ?? owner.address;
  const target = stage === "spend" ? dep.gate : "0x000000000000000000000000000000000000dEaD";
  const gc = new GuardController(pub, wal("BLOX_BROADCASTER_KEY"), dep.bloxAccount, sepolia);
  const meta = await signedMeta({
    target, operationType: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_OPERATION,
    execSel: SPEND_SEL, execParams: encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [to, amount]),
    handlerSel: GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    action: TxAction.SIGN_META_REQUEST_AND_APPROVE, gasLimit: 300_000n,
  });
  const label = `${stage} $${Number(amount) / 1e6}`;
  if (stage === "spend-bad-target") {
    // The SDK's strict pre-flight would refuse to send; skip it so the hard revert is mined on-chain as evidence.
    try {
      const res = await gc.requestAndApproveExecution(meta, { from: broadcaster.address, gas: 2_000_000n, simulationMode: "skip" });
      const hash = res.hash ?? res;
      const rc = await pub.waitForTransactionReceipt({ hash });
      console.log(`${label}: outer ${rc.status} https://sepolia.etherscan.io/tx/${hash}`);
      process.exit(rc.status === "reverted" ? 2 : 0);
    } catch (e) { console.log(`${label}: ${e.shortMessage ?? e.message}`); process.exit(2); }
  }
  const res = await gc.requestAndApproveExecution(meta, { from: broadcaster.address, gas: 2_000_000n });
  const rc = await report(res, label);
  const gateAbi = JSON.parse(fs.readFileSync(ROOT + "artifacts/contracts/MandateGate.sol/MandateGate.json", "utf8")).abi;
  const { decodeErrorResult } = await import("viem");
  let rejected = false;
  for (const o of rc.inner) {
    if (o.statusName === "COMPLETED") { console.log(`  ACCEPTED: tx record ${o.txId} COMPLETED, funds moved`); continue; }
    rejected = true;
    let why = o.failure?.message ?? "unknown";
    try { const d = decodeErrorResult({ abi: gateAbi, data: o.result }); why = `${d.errorName}(${d.args.map((x) => (typeof x === "bigint" ? Number(x) / 1e6 + " USDC" : x)).join(", ")})`; } catch {}
    // permanent on-chain evidence: the account's own transaction record
    const rec = await new GuardController(pub, undefined, dep.bloxAccount, sepolia, owner.address).getTransaction(BigInt(o.txId));
    console.log(`  REJECTED on-chain by MandateGate: ${why}`);
    console.log(`  on-chain record: account tx ${o.txId} status=${rec.status} (6 = FAILED), revert data emitted in TxExecutionResult`);
  }
  process.exit(rejected ? 2 : 0);
} else if (stage === "whitelist") {
  // point an already-configured account at a (re)deployed MandateGate: add it as an allowed target of spend()
  const gc = new GuardController(pub, wal("BLOX_BROADCASTER_KEY"), dep.bloxAccount, sepolia);
  const actions = [{ actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(pub, GUARD_DEF, SPEND_SEL, dep.gate) }];
  const meta = await signedMeta({
    target: dep.bloxAccount, operationType: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH,
    execSel: GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
    execParams: guardConfigBatchExecutionParams(pub, GUARD_DEF, actions),
    handlerSel: GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_META_SELECTOR,
    action: TxAction.SIGN_META_REQUEST_AND_APPROVE, gasLimit: 4_000_000n,
  });
  const rc = await report(await gc.guardConfigBatchRequestAndApprove(meta, { from: broadcaster.address, gas: 9_000_000n }), "whitelist new gate");
  if (rc.inner.some((o) => o.statusName !== "COMPLETED")) throw new Error("whitelist inner failure");
} else if (stage === "dbg") {
  // replay the inner self-call with eth_call, sender spoofed as the account, to surface the real revert
  const { encodeFunctionData, decodeErrorResult } = await import("viem");
  const abi = JSON.parse(fs.readFileSync(ROOT + "node_modules/@bloxchain/contracts/abi/GuardController.abi.json", "utf8"));
  const regData = encodeRegisterFunction(pub, GUARD_DEF, SPEND_SIG, "CRUCIBLE_SPEND", [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE]);
  const wlData = encodeAddTargetToWhitelist(pub, GUARD_DEF, SPEND_SEL, dep.gate);
  const tries = { register: [{ actionType: 2, data: regData }], both: [{ actionType: 2, data: regData }, { actionType: 0, data: wlData }] };
  for (const [name, actions] of Object.entries(tries)) {
    const data = encodeFunctionData({ abi, functionName: "executeGuardConfigBatch", args: [actions] });
    try { for (const gas of [500_000n, 1_000_000n, 2_000_000n, 4_000_000n]) { try { await pub.call({ account: dep.bloxAccount, to: dep.bloxAccount, data, gas }); console.log(name, "gas", gas, "OK"); } catch (e2) { console.log(name, "gas", gas, "FAIL"); } } }
    catch (e) { console.log(name, "REVERT:", e.shortMessage || e.message, "| data:", e.data ?? e.cause?.data ?? e.cause?.cause?.data); }
  }
} else if (stage === "inner") {
  const gc = new GuardController(pub, undefined, dep.bloxAccount, sepolia, owner.address);
  const rc = await pub.getTransactionReceipt({ hash: process.argv[3] });
  console.log(JSON.stringify(gc.readInnerOutcomes(rc), (_, v) => (typeof v === "bigint" ? v.toString() : v), 1));
} else if (stage === "check") {
  const j = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));
  const gc = new GuardController(pub, undefined, dep.bloxAccount, sepolia, owner.address);
  const rbac = new RuntimeRBAC(pub, undefined, dep.bloxAccount, sepolia, owner.address);
  console.log("schema spend():", j(await gc.getFunctionSchema(SPEND_SEL)));
  console.log("whitelist spend():", j(await gc.getFunctionWhitelistTargets(SPEND_SEL)), "(gate =", dep.gate + ")");
  for (const [n, h] of Object.entries(ROLES)) console.log(n, "permissions:", j(await rbac.getActiveRolePermissions(h)));
} else console.log("usage: node scripts/bloxchain.mjs <mint|config|spend> [amountUSDC] [recipient]");
