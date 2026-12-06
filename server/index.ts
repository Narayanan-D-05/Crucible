import express from "express";
import { Live } from "./orchestrator";
import { verifyIdentity } from "../src/ens";
import * as fs from "node:fs";
import * as path from "node:path";
import { env, pub, feedAbi, FEED, ROOT, loadDeployment } from "../scripts/lib";
import { createApp } from "../src/api";
import { recoverStranded } from "./recover";
import { createDataDesk } from "../src/dataDesk";

const live = new Live();

/** The x402 data desk the Quant agent buys from: the last 150 Chainlink updates, priced at 0.01 HBAR. */
export async function feedHistory(n: number) {
  const [id] = await pub.readContract({ address: FEED, abi: feedAbi, functionName: "latestRoundData" });
  const rows = await Promise.all(Array.from({ length: n }, (_, i) => pub.readContract({ address: FEED, abi: feedAbi, functionName: "getRoundData", args: [id - BigInt(n - 1 - i)] })));
  return rows.map((r) => ({ t: Number(r[3]), price: Number(r[1]) / 1e8 }));
}
const app = express();
app.use(express.json());

// The web app can live on another domain (for example Vercel). LIVE_ALLOWED_ORIGINS is a comma-separated list of the
// origins allowed to call /api; unset means any origin may read, and starting a round is still guarded by preflight().
const allowed = (env.LIVE_ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && (allowed.length === 0 || allowed.includes(origin))) {
    res.set({ "Access-Control-Allow-Origin": allowed.length === 0 ? "*" : origin, Vary: "Origin", "Access-Control-Allow-Headers": "content-type, x-live-token", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" });
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use("/desk", createDataDesk({
  history: () => feedHistory(150), payTo: env.X402_MERCHANT_ID, priceTinybar: "1000000",
  facilitatorUrl: env.X402_FACILITATOR_URL || "https://api.testnet.blocky402.com",
}));

// Optional: set LIVE_START_TOKEN to stop strangers from spending testnet funds on your behalf.
const guard = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const need = env.LIVE_START_TOKEN;
  if (need && req.get("x-live-token") !== need) return res.status(401).json({ error: "start token required" });
  next();
};

app.get("/api/live/state", async (_req, res) => {
  try { res.json(await live.state()); } catch (e: any) { res.status(502).json({ error: String(e.message ?? e) }); }
});

// Look an agent up by its ENS name: the name resolves on Ethereum, then the Hedera registry and arena are checked against it.
app.get("/api/agent/:name", async (req, res) => {
  try { res.json(await verifyIdentity(req.params.name)); } catch (e: any) { res.status(502).json({ error: String(e.message ?? e) }); }
});

app.post("/api/live/start", guard, async (_req, res) => {
  try { await live.preflight(); live.start(); res.json({ ok: true }); } catch (e: any) { res.status(409).json({ error: String(e.message ?? e) }); }
});

// The paid rating lookup (x402 on Hedera) and the free recompute, under /api/x402. An ENS name resolves on Sepolia first.
const D: any = loadDeployment();
app.use("/api/x402", createApp({
  rpcUrl: env.HEDERA_RPC_URL || "https://testnet.hashio.io/api", arena: D.arena, gate: D.gate, topicId: D.topicId,
  payTo: env.X402_MERCHANT_ID, priceTinybar: env.X402_PRICE_TINYBAR || "100000",
  facilitatorUrl: env.X402_FACILITATOR_URL || "https://api.testnet.blocky402.com", ensRpcUrl: env.SEPOLIA_RPC_URL,
}));

// In a deployment the built web app is served from this same process (so /api is same-origin).
const dist = path.join(ROOT, "web", "dist");
if (fs.existsSync(dist)) app.use(express.static(dist));

// Server-sent events: replays everything so far, then streams new events as they happen.
app.get("/api/live/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  live.history.forEach(send);
  live.listeners.add(send);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  req.on("close", () => { clearInterval(ping); live.listeners.delete(send); });
});

const port = Number(process.env.PORT || env.LIVE_PORT || 4022);
app.listen(port, () => {
  console.log(`crucible live server on :${port} (Hedera testnet, model ${live.cfg.model} via ${live.cfg.provider})`);
  recoverStranded().catch((e) => console.log("recovery check failed:", String(e?.shortMessage ?? e?.message ?? e)));
});
