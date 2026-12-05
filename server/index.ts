import express from "express";
import { Live } from "./orchestrator";
import { verifyIdentity } from "../src/ens";
import { env } from "../scripts/lib";

const live = new Live();
const app = express();
app.use(express.json());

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

app.post("/api/live/start", guard, (_req, res) => {
  try { live.start(); res.json({ ok: true }); } catch (e: any) { res.status(409).json({ error: String(e.message ?? e) }); }
});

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
app.listen(port, () => console.log(`crucible live server on :${port} (Hedera testnet, model ${live.cfg.model} via ${live.cfg.provider})`));
