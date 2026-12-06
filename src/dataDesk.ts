import express from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { features, type Obs } from "./forecast";
import type { VolQuote } from "./paidData";

export interface DataDeskConfig {
  /** Reads the most recent Chainlink updates (oldest first). The desk sells what it computes from them. */
  history: () => Promise<Obs[]>;
  /** Hedera account that receives the payment. */
  payTo: string;
  priceTinybar: string;
  facilitatorUrl: string;
  /** How long a computed quote is reused, in ms (the feed only moves every few minutes). */
  cacheMs?: number;
}

/**
 * The data desk: a small x402 seller. An agent pays 0.01 HBAR on Hedera and receives a volatility estimate taken over a
 * longer window than the agent can afford to read for itself on every round (the last 150 Chainlink updates, about a day).
 * It is run by the Crucible operator and says so in every response; payment is the same real flow as any x402 service
 * (402, signed Hedera transfer, facilitator verify and settle).
 */
export function createDataDesk(cfg: DataDeskConfig) {
  const router = express.Router();
  const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: cfg.facilitatorUrl })).register("hedera:testnet", new ExactHederaScheme());
  router.use(
    paymentMiddleware(
      {
        "GET /quote/:pair": {
          accepts: [{ scheme: "exact", network: "hedera:testnet", payTo: cfg.payTo, price: { amount: cfg.priceTinybar, asset: "0.0.0" } }],
          description: "HBAR/USD price and annualised volatility over the last 150 Chainlink updates.",
          mimeType: "application/json",
        },
      },
      server,
    ),
  );

  let cached: { at: number; quote: VolQuote } | null = null;
  router.get("/quote/:pair", async (req, res) => {
    if (req.params.pair !== "HBAR-USD") return res.status(404).json({ error: "only HBAR-USD is quoted" });
    try {
      if (!cached || Date.now() - cached.at > (cfg.cacheMs ?? 60_000)) {
        const obs = await cfg.history();
        const f = features(obs, obs[obs.length - 1].price, 3600);
        cached = {
          at: Date.now(),
          quote: {
            pair: "HBAR-USD", price: f.spot, change1hPct: f.change1hPct,
            volatility1hAnnualised: f.sigmaAnnual,
            source: `Chainlink HBAR/USD on Hedera testnet, ${obs.length} updates, ${Math.round((obs[obs.length - 1].t - obs[0].t) / 3600)} hours`,
            seller: "Crucible data desk (operator-run)",
          },
        };
      }
      res.json(cached.quote);
    } catch (e: any) {
      res.status(502).json({ error: "feed unavailable", detail: String(e.message ?? e) });
    }
  });
  return router;
}
