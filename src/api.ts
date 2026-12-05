import express from "express";
import { createPublicClient, http, isAddress, type Chain, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import arenaArtifact from "../artifacts/contracts/CrucibleArena.sol/CrucibleArena.json";
import { fetchTopic } from "./mirror";
import { verifyAgent, type VerifyReport } from "./verify";

const abi = arenaArtifact.abi as any;
const jsonSafe = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));

export interface ApiConfig {
  /** viem chain of the arena (default Sepolia). */
  chain?: Chain;
  rpcUrl: string;
  arena: Hex;
  topicId: string;
  /** Hedera account that receives x402 payments for rating lookups. */
  payTo: string;
  /** Price per rating lookup in tinybars (1 HBAR = 100_000_000). */
  priceTinybar: string;
  /** Real x402 facilitator that verifies and settles payments on hedera:testnet. */
  facilitatorUrl: string;
  mirror?: string;
}

export function createApp(cfg: ApiConfig) {
  const client = createPublicClient({ chain: cfg.chain ?? sepolia, transport: http(cfg.rpcUrl) });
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
          description: "Crucible agent rating, tier and current spending mandate (on-chain, recomputable via /verify)",
          mimeType: "application/json",
        },
      },
      server,
    ),
  );

  const parseAgent = (raw: string): Hex | null => (isAddress(raw) ? (raw as Hex) : null);

  app.get("/health", (_req, res) => res.json({ ok: true, arena: cfg.arena, topicId: cfg.topicId }));

  app.get("/rating/:agent", async (req, res) => {
    const agent = parseAgent(req.params.agent);
    if (!agent) return res.status(400).json({ error: "agent must be an address" });
    const a = await read("agents", [agent]);
    if (Number(a[0]) === 0) return res.status(404).json({ error: "agent not registered" });
    const [mandate, tier, rounds] = await Promise.all([read("mandateOf", [agent]), read("tierOf", [agent]), read("roundCount")]);
    res.json(jsonSafe({
      agent, status: ["None", "Active", "Pruned"][Number(a[0])], account: a[1], rating: a[2], settledRounds: a[3],
      uaid: a[4], ens: a[5], tier, mandate,
      mandateUnit: (cfg.chain?.id ?? 11155111) === 296 ? "tinybar (1 HBAR = 1e8)" : "USDC base units (6 decimals)", arena: cfg.arena, totalRounds: rounds,
      verify: `/verify/${agent}`,
    }));
  });

  // ---- free route: anyone can recompute the rating from HCS + chain
  app.get("/verify/:agent", async (req, res) => {
    const agent = parseAgent(req.params.agent);
    if (!agent) return res.status(400).json({ error: "agent must be an address" });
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
