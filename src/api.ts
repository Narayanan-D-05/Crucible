import express from "express";
import { createPublicClient, defineChain, http, isAddress, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import arenaArtifact from "../artifacts/contracts/CrucibleArena.sol/CrucibleArena.json";
import { fetchTopic } from "./mirror";
import { verifyAgent, type VerifyReport } from "./verify";

const abi = arenaArtifact.abi as any;
const jsonSafe = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));

export interface ApiConfig {
  /** Hedera testnet JSON-RPC, where the arena lives. */
  rpcUrl: string;
  arena: Hex;
  /** Optional rating-scaled gate. When set, the ceiling is read from it instead of the arena's tier table. */
  gate?: Hex;
  topicId: string;
  /** Hedera account that receives x402 payments for rating lookups. */
  payTo: string;
  /** Price per rating lookup in tinybars (1 HBAR = 100_000_000). */
  priceTinybar: string;
  /** Real x402 facilitator that verifies and settles payments on hedera:testnet. */
  facilitatorUrl: string;
  /** Ethereum Sepolia RPC. When set, `/rating/agenta.crucibleagents.eth` resolves the ENS name first. */
  ensRpcUrl?: string;
  mirror?: string;
}

export function createApp(cfg: ApiConfig) {
  const hedera = defineChain({ id: 296, name: "Hedera Testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: [cfg.rpcUrl] } } });
  const client = createPublicClient({ chain: hedera, transport: http(cfg.rpcUrl, { timeout: 30_000, retryCount: 4 }) });
  const ens = cfg.ensRpcUrl ? createPublicClient({ chain: sepolia, transport: http(cfg.ensRpcUrl, { timeout: 30_000, retryCount: 4 }) }) : null;
  const read = (fn: string, args: unknown[] = []) => client.readContract({ address: cfg.arena, abi, functionName: fn, args }) as Promise<any>;
  const app = express();

  // ---- paid route: gated by the real x402 flow (402 -> signed Hedera transfer -> facilitator verify/settle)
  const facilitator = new HTTPFacilitatorClient({ url: cfg.facilitatorUrl });
  const server = new x402ResourceServer(facilitator).register("hedera:testnet", new ExactHederaScheme());
  app.use(
    paymentMiddleware(
      {
        "GET /rating/:agent": {
          accepts: [{ scheme: "exact", network: "hedera:testnet", payTo: cfg.payTo, price: { amount: cfg.priceTinybar, asset: "0.0.0" } }],
          description: "Crucible agent rating, tier and current spending ceiling. Accepts an address or an ENS name.",
          mimeType: "application/json",
        },
      },
      server,
    ),
  );

  /** An address, or an ENS name that resolves (on Ethereum) to the agent's address. */
  const resolveAgent = async (raw: string): Promise<Hex | null> => {
    if (isAddress(raw)) return raw as Hex;
    if (ens && raw.endsWith(".eth")) return ((await ens.getEnsAddress({ name: normalize(raw) }).catch(() => null)) as Hex | null) ?? null;
    return null;
  };

  app.get("/health", (_req, res) => res.json({ ok: true, arena: cfg.arena, topicId: cfg.topicId, ens: !!ens }));

  app.get("/rating/:agent", async (req, res) => {
    const agent = await resolveAgent(req.params.agent);
    if (!agent) return res.status(400).json({ error: "agent must be an address or an ENS name that resolves" });
    const a = await read("agents", [agent]);
    if (Number(a[0]) === 0) return res.status(404).json({ error: "agent not registered" });
    const [mandate, tier, rounds] = await Promise.all([(cfg.gate ? client.readContract({ address: cfg.gate, abi: [{ type: "function", name: "ceilingOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }] as any, functionName: "ceilingOf", args: [agent] }) : read("mandateOf", [agent])), read("tierOf", [agent]), read("roundCount")]);
    res.json(jsonSafe({
      agent, ensName: req.params.agent.endsWith(".eth") ? req.params.agent : undefined,
      status: ["None", "Active", "Pruned"][Number(a[0])], rating: a[2], settledRounds: a[3], tier,
      ceilingHbar: Number(mandate) / 1e8, arena: cfg.arena, totalRounds: rounds, verify: `/verify/${agent}`,
    }));
  });

  // ---- free route: anyone can recompute the rating from HCS + chain
  app.get("/verify/:agent", async (req, res) => {
    const agent = await resolveAgent(req.params.agent);
    if (!agent) return res.status(400).json({ error: "agent must be an address or an ENS name that resolves" });
    try {
      const records = await fetchTopic(cfg.topicId, cfg.mirror);
      const report: VerifyReport = await verifyAgent({ client: client as any, arena: cfg.arena, agent, records });
      res.json(jsonSafe(report));
    } catch (e: any) {
      res.status(502).json({ error: "verification data unavailable", detail: String(e.message ?? e) });
    }
  });

  return app;
}
