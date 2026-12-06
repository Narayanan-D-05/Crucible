/**
 * ENS <-> Hedera. ENS (on Ethereum Sepolia) is the public name and credential for agents that live and are rated on Hedera.
 *
 *  - ENSIP-25 record on the ENS name points at the agent's entry in the ERC-8004 registry ON HEDERA (ERC-7930 address, chain 296).
 *  - The registry entry's registration file points back at the ENS name. `verifyIdentity` checks both directions.
 *  - The Hedera arena's rating, ceiling and status are published into the name's text records, so anyone resolving the name
 *    sees the credential and where to recompute it. The operator writes these; agents cannot edit them (key-scoped edit rights).
 *  - If the Hedera arena prunes an agent, its ENS name is unregistered.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parse } from "dotenv";
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, http, parseAbi, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { labelhash, normalize, packetToBytes } from "viem/ens";
import arenaArt from "../artifacts/contracts/CrucibleArena.sol/CrucibleArena.json";

const ROOT = path.resolve(__dirname, "..");
const envFile = path.join(ROOT, ".env");
const env: Record<string, string> = { ...(process.env as Record<string, string>), ...(fs.existsSync(envFile) ? parse(fs.readFileSync(envFile)) : {}) };
const norm = (k: string) => (k.startsWith("0x") ? k : "0x" + k) as Hex;

export const HEDERA_CHAIN_ID = 296;
export const REGISTRY_8004: Hex = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
export const PERSONA: Record<string, string> = { agenta: "Quant", agentb: "Trend", agentc: "Skeptic" };

export interface EnsAgent { name: string; agent: Hex; resolver: Hex; keyEnv: string; erc8004?: { registry: string; agentId: string } }
export interface EnsState { ensParent: string; ensUserRegistry: Hex; ensAgents: Record<string, EnsAgent>; ensPruned?: Record<string, unknown> }

const ENS_FILE = path.join(ROOT, "deployments", "ens.json");
const HEDERA_FILE = path.join(ROOT, "deployments", "hedera.json");
export const loadEns = (): EnsState => JSON.parse(fs.readFileSync(ENS_FILE, "utf8"));
export const saveEns = (s: EnsState) => fs.writeFileSync(ENS_FILE, JSON.stringify(s, null, 2));
export const loadHedera = () => JSON.parse(fs.readFileSync(HEDERA_FILE, "utf8")) as { arena: Hex; gate: Hex; topicId: string; erc8004?: Record<string, { agentId: string }> };

// ---------------------------------------------------------------------------------------------------------- clients
const hederaRpc = env.HEDERA_RPC_URL || "https://testnet.hashio.io/api";
const hederaChain = defineChain({ id: HEDERA_CHAIN_ID, name: "Hedera Testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: [hederaRpc] } } });
const flaky = (url: string) => http(url, { timeout: 30_000, retryCount: 5, retryDelay: 700 });
export const ensPub = createPublicClient({ chain: sepolia, transport: flaky(env.SEPOLIA_RPC_URL) });
export const hederaPub = createPublicClient({ chain: hederaChain, transport: flaky(hederaRpc) });
const operator = () => privateKeyToAccount(norm(env.DEPLOYER_KEY)); // the Sepolia operator that administers the agents' resolvers
const ensWallet = () => createWalletClient({ account: operator(), chain: sepolia, transport: flaky(env.SEPOLIA_RPC_URL) });

const arenaAbi = arenaArt.abi as any;
const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)", "function multicall(bytes[] calls) returns (bytes[])"]);
const registryAbi = parseAbi(["function ownerOf(uint256 agentId) view returns (address)", "function tokenURI(uint256 agentId) view returns (string)"]);
const userRegAbi = parseAbi([
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function unregister(uint256 anyId)",
]);

/** ERC-7930 interoperable address (EVM): version 0001, chain type 0000, chain reference, address. */
export function erc7930(chainId: number, addr: string): string {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = "0" + ref;
  return "0x" + "0001" + "0000" + (ref.length / 2).toString(16).padStart(2, "0") + ref + "14" + addr.slice(2).toLowerCase();
}
export const ensip25Key = (agentId: string | number) => `agent-registration[${erc7930(HEDERA_CHAIN_ID, REGISTRY_8004)}][${agentId}]`;
const dns = (name: string) => toHex(packetToBytes(normalize(name)));
export const etherscan = (h: string) => `https://sepolia.etherscan.io/tx/${h}`;

// ------------------------------------------------------------------------------------------------ read the Hedera side
export interface ArenaView { status: "None" | "Active" | "Pruned"; rating: number; rounds: number; ceilingHbar: number }
export async function readArena(agent: Hex): Promise<ArenaView> {
  const D = loadHedera();
  const a: any = await hederaPub.readContract({ address: D.arena, abi: arenaAbi, functionName: "agents", args: [agent] });
  const m: any = await hederaPub.readContract({ abi: D.gate ? parseAbi(["function ceilingOf(address) view returns (uint256)"]) : arenaAbi, address: D.gate ?? D.arena, functionName: D.gate ? "ceilingOf" : "mandateOf", args: [agent] });
  return { status: (["None", "Active", "Pruned"] as const)[Number(a[0])], rating: Number(a[2]), rounds: Number(a[3]), ceilingHbar: Number(m) / 1e8 };
}

const textCalls = (name: string, records: Record<string, string>) =>
  Object.entries(records).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns(name), k, v] }));

async function writeRecords(a: EnsAgent, records: Record<string, string>): Promise<Hex> {
  const req = { account: operator(), address: a.resolver, abi: resolverAbi, functionName: "multicall", args: [textCalls(a.name, records)] } as const;
  const { request } = await ensPub.simulateContract(req);
  const hash = await ensWallet().writeContract(request);
  const rc = await ensPub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`ENS write reverted for ${a.name}`);
  return hash;
}

const contextJson = (label: string, a: EnsAgent) => {
  const D = loadHedera();
  return JSON.stringify({
    kind: "crucible-agent", persona: PERSONA[label] ?? label, chain: "hedera:testnet",
    arena: `eip155:${HEDERA_CHAIN_ID}:${D.arena}`, auditTopic: D.topicId,
    registry: `eip155:${HEDERA_CHAIN_ID}:${REGISTRY_8004}`, agentId: a.erc8004?.agentId,
  });
};

/** Points the name at the agent's ERC-8004 entry on Hedera (ENSIP-25) and describes where it lives. */
export async function linkToHedera(label: string, oldSepoliaKey?: string): Promise<Hex> {
  const s = loadEns();
  const a = s.ensAgents[label];
  if (!a?.erc8004) throw new Error(`${label} has no ERC-8004 entry recorded`);
  const records: Record<string, string> = { [ensip25Key(a.erc8004.agentId)]: "1", "agent-context": contextJson(label, a) };
  if (oldSepoliaKey) records[oldSepoliaKey] = ""; // clear the earlier link to a Sepolia registry entry
  return writeRecords(a, records);
}

/** Publishes the Hedera arena's view of this agent into its ENS records. The agent itself cannot write these keys. */
export async function publishRating(label: string): Promise<{ hash: Hex; view: ArenaView; records: Record<string, string> }> {
  const s = loadEns();
  const a = s.ensAgents[label];
  const D = loadHedera();
  const view = await readArena(a.agent);
  const records = {
    "crucible.rating": String(view.rating),
    "crucible.ceiling": `${view.ceilingHbar} HBAR`,
    "crucible.status": view.status.toLowerCase(),
    "crucible.rounds": String(view.rounds),
    "crucible.arena": `eip155:${HEDERA_CHAIN_ID}:${D.arena}`,
    "crucible.verify": `https://hashscan.io/testnet/topic/${D.topicId}`,
  };
  return { hash: await writeRecords(a, records), view, records };
}

// ------------------------------------------------------------------------------------------------ verify both directions
export interface Check { name: string; ok: boolean; detail: string }
export interface IdentityReport { name: string; ok: boolean; checks: Check[]; address?: string; records: Record<string, string>; arena?: ArenaView }

const txt = (name: string, key: string) => ensPub.getEnsText({ name: normalize(name), key }).catch(() => null);

/** Resolves the ENS name, then confirms the Hedera registry entry and arena agree with it, and that the registry entry points back. */
export async function verifyIdentity(nameOrLabel: string): Promise<IdentityReport> {
  const s = loadEns();
  const entry = Object.entries(s.ensAgents).find(([l, a]) => a.name === nameOrLabel || l === nameOrLabel);
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  if (!entry) return { name: nameOrLabel, ok: false, checks: [{ name: "name is in the Crucible fleet", ok: false, detail: "unknown name" }], records: {} };
  const [, a] = entry;
  const name = a.name;

  const addr = await ensPub.getEnsAddress({ name: normalize(name) }).catch(() => null);
  add("ENS name resolves to an address", !!addr, addr ?? "no address record");
  add("address is the agent's key", !!addr && addr.toLowerCase() === a.agent.toLowerCase(), addr ?? "");

  const keys = ["agent-context", "crucible.rating", "crucible.ceiling", "crucible.status", "crucible.rounds", "crucible.arena"];
  const records: Record<string, string> = {};
  await Promise.all(keys.map(async (k) => { const v = await txt(name, k); if (v) records[k] = v; }));

  let arena: ArenaView | undefined;
  const id = a.erc8004?.agentId;
  if (id) {
    const link = await txt(name, ensip25Key(id));
    add("ENS record links to the Hedera registry entry (ENSIP-25)", !!link, link ? `agent #${id} in the ERC-8004 registry on Hedera` : "record missing");
    try {
      const owner = (await hederaPub.readContract({ address: REGISTRY_8004, abi: registryAbi, functionName: "ownerOf", args: [BigInt(id)] })) as string;
      add("registry entry is owned by the same address", !!addr && owner.toLowerCase() === addr.toLowerCase(), owner);
      const uri = (await hederaPub.readContract({ address: REGISTRY_8004, abi: registryAbi, functionName: "tokenURI", args: [BigInt(id)] })) as string;
      const file = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString());
      const back = (file.services ?? []).some((x: any) => x.name === "ENS" && x.endpoint === name);
      add("registry entry points back at the ENS name", back, back ? name : "registration file does not name this ENS name");
    } catch (e: any) { add("registry entry readable on Hedera", false, String(e.shortMessage ?? e.message)); }
  }
  try {
    arena = await readArena(a.agent);
    const published = records["crucible.rating"];
    add("ENS rating record matches the Hedera arena", published !== undefined && Number(published) === arena.rating, `ENS ${published ?? "none"} vs arena ${arena.rating}`);
  } catch (e: any) { add("Hedera arena readable", false, String(e.shortMessage ?? e.message)); }
  return { name, ok: checks.every((c) => c.ok), checks, address: addr ?? undefined, records, arena };
}

// -------------------------------------------------------------------------------------------------------- prune hook
/** Unregisters the ENS name of any agent the Hedera arena has pruned. `drill` forces it for one label (operational drill, labelled as such). */
export async function pruneFromArena(opts: { only?: string; drill?: boolean } = {}): Promise<{ label: string; arena: string; action: string; tx?: string }[]> {
  const s = loadEns();
  const out: { label: string; arena: string; action: string; tx?: string }[] = [];
  for (const [label, a] of Object.entries(s.ensAgents)) {
    if (opts.only && label !== opts.only) continue;
    const view = await readArena(a.agent);
    const st = await ensPub.readContract({ address: s.ensUserRegistry, abi: userRegAbi, functionName: "getState", args: [BigInt(labelhash(label))] });
    if (st.status !== 2) { out.push({ label, arena: view.status, action: "name already absent" }); continue; }
    if (view.status !== "Pruned" && !opts.drill) { out.push({ label, arena: view.status, action: "kept" }); continue; }
    const { request } = await ensPub.simulateContract({ account: operator(), address: s.ensUserRegistry, abi: userRegAbi, functionName: "unregister", args: [st.tokenId] });
    const hash = await ensWallet().writeContract(request);
    await ensPub.waitForTransactionReceipt({ hash });
    const ensAgents = { ...s.ensAgents }; delete ensAgents[label];
    saveEns({ ...s, ensAgents, ensPruned: { ...(s.ensPruned ?? {}), [label]: { ...a, at: new Date().toISOString(), arenaStatus: view.status, drill: !!opts.drill } } });
    out.push({ label, arena: view.status, action: opts.drill ? "unregistered (drill)" : "unregistered (pruned by the arena)", tx: etherscan(hash) });
  }
  return out;
}
