// ENSv2 (Sepolia) integration: register the parent name, then manage the agent subtree.
// Usage: node scripts/ens.mjs <register|...>
import fs from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbi, toHex, zeroAddress, zeroHash, formatUnits, encodeFunctionData, keccak256, toBytes, labelhash, namehash } from "viem";
import { normalize, packetToBytes } from "viem/ens";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { parse } from "dotenv";

const env = parse(fs.readFileSync(".env"));
const dep = JSON.parse(fs.readFileSync("deployments/sepolia.json", "utf8"));
const save = (p) => { Object.assign(dep, p); fs.writeFileSync("deployments/sepolia.json", JSON.stringify(dep, null, 2)); };
const norm = (k) => (k.startsWith("0x") ? k : "0x" + k);
const rpc = http(env.SEPOLIA_RPC_URL);
const pub = createPublicClient({ chain: sepolia, transport: rpc });
const acct = privateKeyToAccount(norm(env.DEPLOYER_KEY));
const wal = createWalletClient({ account: acct, chain: sepolia, transport: rpc });
// ABI fragments: signatures verified against the live Sepolia ENSv2 contracts (selectors present in deployed bytecode).
const registrarAbi = parseAbi([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function commitmentAt(bytes32 commitment) view returns (uint64)",
  "function commit(bytes32 commitment)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)",
  "function MIN_COMMITMENT_AGE() view returns (uint64)",
]);
const mockUsdcAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

// live ENSv2 Sepolia deployment (the one the viem Universal Resolver proxy resolves through; verified on-chain)
export const ENS = {
  registrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3",
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  publicResolver: "0xdc4a563d00f5c3012b699794eb9e13a561be386f",
  mockUsdc: "0x240b0316df57887dbbe58b586508b19e633a14aa",
};
const LABEL = env.ENS_PARENT_LABEL || "crucibleagents";
const DURATION = 31_536_000n;
const tx = async (label, req) => {
  const { request } = await pub.simulateContract({ account: acct, ...req }); // fail before spending gas
  const hash = await wal.writeContract(request);
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`${label}: ${rc.status} https://sepolia.etherscan.io/tx/${hash}`);
  if (rc.status !== "success") throw new Error(label + " reverted");
  return rc;
};
const stage = process.argv[2];

if (stage === "register") {
  const reg = { address: ENS.registrar, abi: registrarAbi };
  if (!(await pub.readContract({ ...reg, functionName: "isAvailable", args: [LABEL] }))) throw new Error(`${LABEL}.eth is not available`);
  const [base, premium] = await pub.readContract({ ...reg, functionName: "getRegisterPrice", args: [LABEL, DURATION, ENS.mockUsdc] });
  const price = base + premium;
  console.log(`price ${formatUnits(price, 6)} mUSDC for 1 year`);
  const erc20 = { address: ENS.mockUsdc, abi: mockUsdcAbi };
  const have = await pub.readContract({ ...erc20, functionName: "balanceOf", args: [acct.address] });
  if (have < price) await tx("mint mUSDC", { ...erc20, functionName: "mint", args: [acct.address, price * 10n] });
  await tx("approve registrar", { ...erc20, functionName: "approve", args: [ENS.registrar, price] });
  const secret = dep.ensSecret ?? toHex(crypto.getRandomValues(new Uint8Array(32)));
  save({ ensSecret: secret });
  const args = [LABEL, acct.address, secret, zeroAddress, ENS.publicResolver, DURATION, zeroHash];
  const commitment = await pub.readContract({ ...reg, functionName: "makeCommitment", args });
  const at = await pub.readContract({ ...reg, functionName: "commitmentAt", args: [commitment] });
  if (at === 0n) { await tx("commit", { ...reg, functionName: "commit", args: [commitment] }); }
  const minAge = Number(await pub.readContract({ ...reg, functionName: "MIN_COMMITMENT_AGE" }));
  console.log(`waiting ${minAge + 5}s for the commitment to mature ...`);
  await new Promise((r) => setTimeout(r, (minAge + 5) * 1000));
  await tx("register", { ...reg, functionName: "register", args: [LABEL, acct.address, secret, zeroAddress, ENS.publicResolver, DURATION, ENS.mockUsdc, zeroHash] });
  save({ ensParent: `${LABEL}.eth` });
  console.log("registered", `${LABEL}.eth`, "owner", acct.address);
}

// ---------------------------------------------------------------------------------------------------------------
// Agent subtree. Signatures below are the live Sepolia ENSv2 ones (official ens-cli, contracts-v2 2026-10-01).
// ---------------------------------------------------------------------------------------------------------------
const ALL_ROLES = BigInt("0x" + "1".repeat(64));
const SUBREGISTRY_IMPL = "0x9BD8a88719068D09ecee662f36C0E3856708366a";
const RESOLVER_IMPL = "0x115eb53F0c60696633855F90b138178Fb40b2b2C";
const FACTORY = "0xDa70306C98E97eCe36F997a21368e53298572991";
const factoryAbi = parseAbi(["function deployProxy(address implementation, uint256 salt, bytes data) returns (address)"]);
const userRegAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants)",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expires) returns (uint256)",
  "function unregister(uint256 anyId)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function getResolver(string label) view returns (address)",
]);
const ethRegAbi = parseAbi([
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function setSubregistry(uint256 tokenId, address registry)",
  "function getSubregistry(string label) view returns (address)",
]);
const resolverAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
]);
const dns = (name) => toHex(packetToBytes(normalize(name)));
const saltOf = (s) => BigInt(keccak256(toBytes(s)));
const sendTx = async (label, req, { skipSim = false, gas } = {}) => {
  const base = { account: acct, ...req };
  const request = skipSim ? base : (await pub.simulateContract(base)).request;
  const hash = await wal.writeContract(gas ? { ...request, gas } : request);
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`${label}: ${rc.status} https://sepolia.etherscan.io/tx/${hash}`);
  return rc;
};
// ERC-7930 interoperable address of the Crucible arena (eip155:11155111): version 0001, type 0000, chainRef len 03 = aa36a7, addr len 14
const erc7930 = (addr) => "0x" + "0001" + "0000" + "03" + "aa36a7" + "14" + addr.slice(2).toLowerCase();
const DELEGATED_KEYS = ["agent-context", "agent-endpoint[a2a]"]; // keys an agent may edit itself; everything else is operator-attested
const parentLabel = () => (dep.ensParent ?? `${LABEL}.eth`).replace(/\.eth$/, "");
const parentId = () => BigInt(labelhash(parentLabel()));

if (stage === "subtree") {
  const parent = await pub.readContract({ address: ENS.ethRegistry, abi: ethRegAbi, functionName: "getState", args: [parentId()] });
  if (parent.status !== 2) throw new Error(`${parentLabel()}.eth is not registered (status ${parent.status})`);
  let registry = dep.ensUserRegistry ?? (await pub.readContract({ address: ENS.ethRegistry, abi: ethRegAbi, functionName: "getSubregistry", args: [parentLabel()] }));
  if (!registry || registry === zeroAddress) {
    const data = encodeFunctionData({ abi: userRegAbi, functionName: "initialize", args: [[{ account: acct.address, roleBitmap: ALL_ROLES }]] });
    const req = { address: FACTORY, abi: factoryAbi, functionName: "deployProxy", args: [SUBREGISTRY_IMPL, saltOf(`crucible:registry:${parentLabel()}`), data] };
    registry = (await pub.simulateContract({ account: acct, ...req })).result;
    await sendTx("deploy UserRegistry proxy", req);
    await sendTx("attach subregistry to parent", { address: ENS.ethRegistry, abi: ethRegAbi, functionName: "setSubregistry", args: [parent.tokenId, registry] });
  }
  save({ ensUserRegistry: registry });
  console.log("subregistry for", `${parentLabel()}.eth`, "=", registry);
} else if (stage === "agent") {
  // node scripts/ens.mjs agent <AGENT_KEY_ENV> <label> <model>
  const [keyEnv, label, model] = process.argv.slice(3);
  const agent = privateKeyToAccount(norm(env[keyEnv])).address;
  const name = `${label}.${parentLabel()}.eth`;
  const registry = dep.ensUserRegistry;
  const parent = await pub.readContract({ address: ENS.ethRegistry, abi: ethRegAbi, functionName: "getState", args: [parentId()] });
  const regKey = `agent-registration[${erc7930(dep.arena)}][${agent}]`;
  const context = JSON.stringify({ kind: "crucible-agent", model, arena: dep.arena, chain: "eip155:11155111", hcsTopic: dep.topicId, verify: "recompute rating from the HCS topic + arena events" });
  const setters = [
    encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns(name), "agent-context", context] }),
    encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns(name), regKey, "1"] }),
    encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dns(name), 60n, agent] }),
  ];
  // 1) the agent's own resolver; the operator administers it
  let resolver = dep.ensAgents?.[label]?.resolver;
  if (!resolver) {
    const init = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: acct.address, roleBitmap: ALL_ROLES }], setters] });
    const req = { address: FACTORY, abi: factoryAbi, functionName: "deployProxy", args: [RESOLVER_IMPL, saltOf(`crucible:resolver:${name}`), init] };
    resolver = (await pub.simulateContract({ account: acct, ...req })).result;
    await sendTx(`deploy resolver for ${name}`, req);
  }
  // 2) Enhanced Access Control: delegate ONLY the self-description keys to the agent
  for (const key of DELEGATED_KEYS) {
    const setter = encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns(name), key, ""] });
    await sendTx(`delegate "${key}" to agent`, { address: resolver, abi: resolverAbi, functionName: "grantSetterRoles", args: [setter, agent] });
  }
  // 3) the subname itself: owned by the agent, no admin roles, bound to its own resolver
  await sendTx(`register ${name}`, { address: registry, abi: userRegAbi, functionName: "register", args: [label, agent, zeroAddress, resolver, 0n, parent.expiry] });
  save({ ensAgents: { ...(dep.ensAgents ?? {}), [label]: { name, agent, resolver, keyEnv } } });
  console.log("agent name ready:", name, "resolver", resolver);
} else if (stage === "agent-edit") {
  // node scripts/ens.mjs agent-edit <label>   -> the agent edits a delegated key (allowed) and an operator-only key (rejected)
  const label = process.argv[3];
  const a = dep.ensAgents[label];
  const agentAcct = privateKeyToAccount(norm(env[a.keyEnv]));
  const agentWal = createWalletClient({ account: agentAcct, chain: sepolia, transport: rpc });
  const regKey = `agent-registration[${erc7930(dep.arena)}][${a.agent}]`;
  const call = (key, value) => ({ account: agentAcct, address: a.resolver, abi: resolverAbi, functionName: "setText", args: [dns(a.name), key, value] });
  const value = `updated by the agent itself at ${new Date().toISOString()}`;
  { const { request } = await pub.simulateContract(call("agent-context", value)); const h = await agentWal.writeContract(request); await pub.waitForTransactionReceipt({ hash: h }); console.log("ALLOWED  agent edits \"agent-context\":", `https://sepolia.etherscan.io/tx/${h}`); }
  try { await pub.simulateContract(call(regKey, "0")); console.log("UNEXPECTED: operator-only key was writable by the agent"); process.exit(1); }
  catch (e) {
    console.log("DENIED   agent edits operator-only registration key (simulation):", (e.cause?.data?.errorName ?? e.shortMessage ?? e.message).toString().slice(0, 120));
    const h = await agentWal.writeContract({ ...call(regKey, "0"), gas: 400_000n }); // mine the revert as on-chain evidence
    const rc = await pub.waitForTransactionReceipt({ hash: h });
    console.log("         mined:", rc.status, `https://sepolia.etherscan.io/tx/${h}`);
  }
} else if (stage === "link8004") {
  // ENSIP-25: tie each ENS name to its ERC-8004 Identity Registry entry. The operator attests it (agents cannot edit this key).
  const REGISTRY_8004 = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
  for (const [label, a] of Object.entries(dep.ensAgents ?? {})) {
    const id = dep.erc8004?.[label]?.agentId;
    if (!id) { console.log(`${a.name}: no ERC-8004 agentId yet (run scripts/erc8004.mjs sepolia first)`); continue; }
    const key = `agent-registration[${erc7930(REGISTRY_8004)}][${id}]`;
    await sendTx(`ENSIP-25 ${a.name} -> ERC-8004 #${id}`, { address: a.resolver, abi: resolverAbi, functionName: "setText", args: [dns(a.name), key, "1"] });
    const back = await pub.getEnsText({ name: a.name, key });
    console.log(`  resolves via Universal Resolver: ${key.slice(0, 40)}... = ${JSON.stringify(back)}`);
    save({ ensAgents: { ...dep.ensAgents, [label]: { ...dep.ensAgents[label], erc8004: { registry: REGISTRY_8004, agentId: id } } } });
  }
} else if (stage === "prune") {
  // Crank: any agent the ARENA has marked Pruned loses its name in the subtree (operator holds ROLE_UNREGISTER).
  // node scripts/ens.mjs prune            -> reads arena status for every agent name, unregisters the pruned ones
  // node scripts/ens.mjs prune <label> --drill  -> unregisters regardless of arena status (operational drill, labelled)
  const arenaAbi = JSON.parse(fs.readFileSync("artifacts/contracts/CrucibleArena.sol/CrucibleArena.json", "utf8")).abi;
  const drill = process.argv.includes("--drill"), only = process.argv[3] && !process.argv[3].startsWith("--") ? process.argv[3] : null;
  for (const [label, a] of Object.entries(dep.ensAgents ?? {})) {
    if (only && label !== only) continue;
    const ag = await pub.readContract({ address: dep.arena, abi: arenaAbi, functionName: "agents", args: [a.agent] });
    const status = ["None", "Active", "Pruned"][Number(ag[0])];
    const st = await pub.readContract({ address: dep.ensUserRegistry, abi: userRegAbi, functionName: "getState", args: [BigInt(labelhash(label))] });
    console.log(`${a.name}: arena=${status} ens=${st.status === 2 ? "registered" : "not registered"}`);
    if (st.status !== 2 || (status !== "Pruned" && !drill)) continue;
    await sendTx(`unregister ${a.name}${drill ? " (DRILL, not arena-driven)" : ""}`, { address: dep.ensUserRegistry, abi: userRegAbi, functionName: "unregister", args: [st.tokenId] });
    const ensAgents = { ...dep.ensAgents }; delete ensAgents[label]; save({ ensAgents, ensPruned: { ...(dep.ensPruned ?? {}), [label]: { ...a, at: new Date().toISOString(), drill } } });
  }
} else if (stage === "check") {
  // resolve everything through the live Universal Resolver (what any ENS-aware app sees)
  for (const [label, a] of Object.entries(dep.ensAgents ?? {})) {
    const addr = await pub.getEnsAddress({ name: a.name }).catch((e) => "ERR " + (e.shortMessage ?? e.message).slice(0, 80));
    const ctx = await pub.getEnsText({ name: a.name, key: "agent-context" }).catch((e) => "ERR " + (e.shortMessage ?? e.message).slice(0, 80));
    const reg = await pub.getEnsText({ name: a.name, key: `agent-registration[${erc7930(dep.arena)}][${a.agent}]` }).catch((e) => "ERR " + (e.shortMessage ?? e.message).slice(0, 80));
    console.log(`${a.name}\n  addr    ${addr} ${String(addr).toLowerCase() === a.agent.toLowerCase() ? "(matches agent key)" : ""}\n  context ${ctx}\n  ENSIP-25 link ${reg}`);
  }
} else console.log("usage: node scripts/ens.mjs <register|subtree|agent|agent-edit|check>");
