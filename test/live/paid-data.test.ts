/**
 * LIVE: an agent buys a volatility quote from a THIRD-PARTY x402 service (oracle7, hedera:testnet) with its own Hedera
 * account, and the transfer is checked on the Hedera mirror node. Skipped (never stubbed) without keys.
 * Spends 0.01 HBAR per run.
 */
import { expect } from "chai";
import { parse } from "dotenv";
import * as fs from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { buyVolatility, hederaAccountOf } from "../../src/paidData";

const env = parse(fs.readFileSync(".env"));
const ready = !!env.AGENT_A_KEY;

(ready ? describe : describe.skip)("agent pays a third-party x402 service for its own input (live)", function () {
  this.timeout(240000);
  it("buys a price+volatility quote; the mirror node shows the agent's account paying the service", async () => {
    const key = env.AGENT_A_KEY.startsWith("0x") ? env.AGENT_A_KEY : "0x" + env.AGENT_A_KEY;
    const evm = privateKeyToAccount(key as `0x${string}`).address;
    const accountId = await hederaAccountOf(evm);
    const buy = await buyVolatility({ accountId, privateKeyHex: key });
    console.log(`      ${accountId} paid ${buy.paidTinybar} tinybar to ${buy.payTo}  tx ${buy.settlementTx}`);
    console.log(`      quote: ${JSON.stringify(buy.data)}`);
    expect(buy.data.pair).to.equal("HBAR-USD");
    expect(buy.data.price).to.be.greaterThan(0);
    expect(buy.data.volatility1hAnnualised).to.be.greaterThan(0);
    expect(buy.paidTinybar).to.equal(1_000_000n);              // 0.01 HBAR, read from the chain, not from the service
    expect(buy.payTo).to.match(/^0\.0\.\d+$/);
    expect(buy.payTo).to.not.equal(accountId);                   // a counterparty, not ourselves
  });
});
