// Registers each Crucible agent in the ERC-8004 Identity Registry on Hedera testnet.
// Usage: node scripts/erc8004.mjs [label ...]     (labels default to agenta agentb agentc)
// The registration file is a fully on-chain data: URI. It is written once, then updated with the assigned agentId.
import fs from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbi, parseEventLogs, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { parse } from "dotenv";

const env = parse(fs.readFileSync(".env"));
const chainName = "hedera"; // the agents live and are rated on Hedera; ENS points at these entries
const hederaRpc = env.HEDERA_RPC_URL || "https://testnet.hashio.io/api";
const chain = defineChain({ id: 296, name: "Hedera Testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: [hederaRpc] } } });
const rpc = http(hederaRpc, { timeout: 30_000, retryCount: 5, retryDelay: 700 });
const pub = createPublicClient({ chain, transport: rpc });
const dep = JSON.parse(fs.readFileSync(`deployments/${chainName}.json`, "utf8"));
const save = (p) => { Object.assign(dep, p); fs.writeFileSync(`deployments/${chainName}.json`, JSON.stringify(dep, null, 2)); };
const REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
const abi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 agentId) view returns (string)",
  "function ownerOf(uint256 agentId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);
const norm = (k) => (k.startsWith("0x") ? k : "0x" + k);
const AGENTS = { agenta: "AGENT_A_KEY", agentb: "AGENT_B_KEY", agentc: "AGENT_C_KEY" };
const MODELS = { agenta: "lognormal volatility model", agentb: "momentum heuristic", agentc: "maximum-uncertainty baseline" };
const asUri = (o) => "data:application/json;base64," + Buffer.from(JSON.stringify(o)).toString("base64");
const registryRef = `eip155:${chain.id}:${REGISTRY}`;

const labels = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(AGENTS);
for (const label of labels) {
  const acct = privateKeyToAccount(norm(env[AGENTS[label]]));
  const wal = createWalletClient({ account: acct, chain, transport: rpc });
  const ens = `${label}.crucibleagents.eth`;
  const file = (agentId) => ({
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: ens,
    description: `Crucible forecasting agent (${MODELS[label]}). Its spending authority is set by its verified calibration record.`,
    services: [
      { name: "ENS", endpoint: ens },
      { name: "CrucibleArena", endpoint: `eip155:${chain.id}:${dep.arena}` },
      { name: "HCS-audit-topic", endpoint: `hedera:testnet:topic:${dep.topicId}` },
    ],
    active: true,
    registrations: agentId === undefined ? [] : [{ agentId: Number(agentId), agentRegistry: registryRef }],
  });
  const existing = dep.erc8004?.[label];
  let agentId = existing?.agentId !== undefined ? BigInt(existing.agentId) : undefined;
  if (agentId === undefined) {
    const { request } = await pub.simulateContract({ account: acct, address: REGISTRY, abi, functionName: "register", args: [asUri(file())] });
    const hash = await wal.writeContract(request);
    const rc = await pub.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") throw new Error(`register reverted for ${label}`);
    const ev = parseEventLogs({ abi, logs: rc.logs, eventName: "Registered" })[0];
    agentId = ev.args.agentId;
    console.log(`${label}: registered agentId ${agentId} (owner ${ev.args.owner}) tx ${hash}`);
    save({ erc8004: { ...(dep.erc8004 ?? {}), [label]: { agentId: agentId.toString(), registry: registryRef, owner: acct.address } } });
  }
  if (!dep.erc8004?.[label]?.linked) {
    const { request } = await pub.simulateContract({ account: acct, address: REGISTRY, abi, functionName: "setAgentURI", args: [agentId, asUri(file(agentId))] });
    const hash = await wal.writeContract(request);
    await pub.waitForTransactionReceipt({ hash });
    console.log(`${label}: registration file now links agentId ${agentId} -> ${registryRef}, tx ${hash}`);
    save({ erc8004: { ...dep.erc8004, [label]: { ...dep.erc8004[label], linked: true } } });
  }
  // read it back from the chain: the stored file must contain the agentId we were assigned
  const stored = JSON.parse(Buffer.from((await pub.readContract({ address: REGISTRY, abi, functionName: "tokenURI", args: [agentId] })).split(",")[1], "base64").toString());
  if (stored.registrations?.[0]?.agentId !== Number(agentId)) throw new Error(`${label}: stored registration file does not reference agentId ${agentId}`);
  const owner = await pub.readContract({ address: REGISTRY, abi, functionName: "ownerOf", args: [agentId] });
  console.log(`${label}: ownerOf(${agentId}) = ${owner} ${owner.toLowerCase() === acct.address.toLowerCase() ? "(the agent key)" : "MISMATCH"}`);
}
