/**
 * LIVE: an agent buys a volatility quote from the Crucible data desk (an x402 service on hedera:testnet) with its own Hedera
 * account. The desk reads the real Chainlink feed, the real facilitator settles the payment, and the transfer is checked
 * on the Hedera mirror node. Skipped (never stubbed) without keys. Spends 0.01 HBAR per run.
 */
import { expect } from "chai";
import { parse } from "dotenv";
import * as fs from "node:fs";
import type { Server } from "node:http";
import express from "express";
import { privateKeyToAccount } from "viem/accounts";
import { buyVolatility, hederaAccountOf } from "../../src/paidData";
import { createDataDesk } from "../../src/dataDesk";

const env = parse(fs.readFileSync(".env"));
const ready = !!env.AGENT_A_KEY && !!env.X402_MERCHANT_ID;

(ready ? describe : describe.skip)("agent pays the data desk for its own input (live)", function () {
  this.timeout(240000);
  let server: Server;
  let base = "";

  before(async () => {
    const { pub, feedAbi, FEED } = await import("../../scripts/lib");
    const history = async (n: number) => {
      const [id] = await pub.readContract({ address: FEED, abi: feedAbi, functionName: "latestRoundData" });
      const rows = await Promise.all(Array.from({ length: n }, (_, i) => pub.readContract({ address: FEED, abi: feedAbi, functionName: "getRoundData", args: [id - BigInt(n - 1 - i)] })));
      return rows.map((r) => ({ t: Number(r[3]), price: Number(r[1]) / 1e8 }));
    };
    const app = express();
    app.use("/desk", createDataDesk({ history: () => history(150), payTo: env.X402_MERCHANT_ID, priceTinybar: "1000000", facilitatorUrl: env.X402_FACILITATOR_URL || "https://api.testnet.blocky402.com" }));
    await new Promise<void>((r) => { server = app.listen(0, r); });
    base = `http://localhost:${(server.address() as any).port}/desk`;
  });
  after(() => { server?.close(); });

  it("refuses an unpaid request with a 402 that names the price", async () => {
    const r = await fetch(`${base}/quote/HBAR-USD`);
    expect(r.status).to.equal(402);
    const need = JSON.parse(Buffer.from(r.headers.get("payment-required")!, "base64").toString());
    expect(need.accepts[0].amount).to.equal("1000000");
    expect(need.accepts[0].network).to.equal("hedera:testnet");
  });

  it("sells a quote for 0.01 HBAR; the mirror node shows the agent's account paying the desk", async () => {
    const key = env.AGENT_A_KEY.startsWith("0x") ? env.AGENT_A_KEY : "0x" + env.AGENT_A_KEY;
    const evm = privateKeyToAccount(key as `0x${string}`).address;
    const accountId = await hederaAccountOf(evm);
    const buy = await buyVolatility({ accountId, privateKeyHex: key, baseUrl: base });
    console.log(`      ${accountId} paid ${buy.paidTinybar} tinybar to ${buy.payTo}  tx ${buy.settlementTx}`);
    console.log(`      quote: ${JSON.stringify(buy.data)}`);
    expect(buy.data.pair).to.equal("HBAR-USD");
    expect(buy.data.price).to.be.greaterThan(0);
    expect(buy.data.volatility1hAnnualised).to.be.greaterThan(0);
    expect(buy.paidTinybar).to.equal(1_000_000n);              // 0.01 HBAR, read from the chain, not from the service
    expect(buy.payTo).to.equal(env.X402_MERCHANT_ID);            // the desk's account received it
    expect(buy.payTo).to.not.equal(accountId);                   // a counterparty, not ourselves
  });
});
