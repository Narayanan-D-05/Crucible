/**
 * LIVE: real x402 flow on hedera:testnet through the real Blocky402 facilitator, real HBAR transfer, real Hedera arena reads, ENS name resolved on Ethereum.
 * Skipped (never stubbed) unless HEDERA_* and X402_MERCHANT_ID are set. The payer is the builder's own account, so this
 * proves the mechanics, not external revenue.
 */
import { expect } from "chai";
import { parse } from "dotenv";
import * as fs from "node:fs";
import { x402Client } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { PrivateKey } from "@hiero-ledger/sdk";
import { createApp } from "../../src/api";
import type { AddressInfo } from "node:net";

const env = parse(fs.readFileSync(".env"));
const ready = !!(env.HEDERA_ACCOUNT_ID && env.HEDERA_PRIVATE_KEY && env.X402_MERCHANT_ID && fs.existsSync("deployments/hedera.json"));
const PRICE = "100000"; // 0.001 HBAR
const bal = async (id: string) => BigInt(((await (await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${id}`)).json()) as any).balance.balance);

(ready ? describe : describe.skip)("x402 rating API (live, hedera:testnet)", function () {
  this.timeout(180000);
  const D = ready ? JSON.parse(fs.readFileSync("deployments/hedera.json", "utf8")) : ({} as any);
  const agent = "0x95Cf14Ed373b2Cb18D9C10FC27BdcC82abD4bdDE";
  let base = "", close = () => {};

  before(async () => {
    const app = createApp({ rpcUrl: env.HEDERA_RPC_URL || "https://testnet.hashio.io/api", ensRpcUrl: env.SEPOLIA_RPC_URL, arena: D.arena, topicId: D.topicId, payTo: env.X402_MERCHANT_ID, priceTinybar: PRICE, facilitatorUrl: "https://api.testnet.blocky402.com" });
    const srv = app.listen(0);
    await new Promise((r) => srv.once("listening", r));
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    close = () => srv.close();
  });
  after(() => close());

  it("unpaid request gets a real 402 with Hedera payment requirements", async () => {
    const r = await fetch(`${base}/rating/agenta.crucibleagents.eth`);
    expect(r.status).to.equal(402);
    const req = JSON.parse(Buffer.from(r.headers.get("payment-required")!, "base64").toString());
    expect(req.x402Version).to.equal(2);
    const a = req.accepts[0];
    expect(a.network).to.equal("hedera:testnet");
    expect(a.payTo).to.equal(env.X402_MERCHANT_ID);
    expect(a.amount).to.equal(PRICE);
    expect(a.asset).to.equal("0.0.0");
    expect(a.extra.feePayer).to.match(/^0\.0\.\d+$/);
  });

  it("free /health needs no payment", async () => {
    expect((await fetch(`${base}/health`)).status).to.equal(200);
  });

  it("paid request settles a real HBAR transfer and returns the on-chain rating", async () => {
    const signer = createClientHederaSigner(env.HEDERA_ACCOUNT_ID, PrivateKey.fromStringECDSA(env.HEDERA_PRIVATE_KEY), { network: "hedera:testnet" });
    const client = new x402Client().register("hedera:testnet", new ExactHederaScheme(signer));
    (client as any).setSpendControls?.({ allowedAssets: [{ network: "hedera:testnet", asset: "0.0.0", maxAmountPerPayment: "1000000" }] });
    const pay = wrapFetchWithPayment(fetch, client);
    const before = await bal(env.X402_MERCHANT_ID);
    const r = await pay(`${base}/rating/agenta.crucibleagents.eth`); // the ENS name resolves on Ethereum, the rating is read on Hedera
    expect(r.status).to.equal(200);
    const body: any = await r.json();
    expect(body.agent.toLowerCase()).to.equal(agent.toLowerCase());
    expect(body.ensName).to.equal("agenta.crucibleagents.eth");
    expect(body.ceilingHbar).to.be.a("number");
    expect(body.status).to.equal("Active");
    const settle = JSON.parse(Buffer.from(r.headers.get("payment-response")!, "base64").toString());
    expect(settle.success).to.equal(true);
    console.log("      settlement tx:", settle.transaction, `https://hashscan.io/testnet/transaction/${settle.transaction}`);
    let after = before;
    for (let i = 0; i < 15 && after - before < BigInt(PRICE); i++) { await new Promise((x) => setTimeout(x, 3000)); after = await bal(env.X402_MERCHANT_ID); }
    expect(after - before).to.equal(BigInt(PRICE)); // merchant actually received the money on Hedera
  });

  it("/verify is free and recomputes the rating from HCS + chain", async () => {
    const r = await fetch(`${base}/verify/${agent}`);
    expect(r.status).to.equal(200);
    const rep: any = await r.json();
    expect(rep.recomputedRating).to.equal(rep.onChainRating);
  });
});
