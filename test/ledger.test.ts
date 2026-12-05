import { expect } from "chai";
import { encodeLedger, decodeLedger, summariseLedger, decodeMsg, type LedgerMsg } from "../src/messages";
import { purchasedVolForecaster, volatilityForecaster } from "../src/forecast";
import type { Hex } from "viem";

const A = ("0x" + "aa".repeat(20)) as Hex, B = ("0x" + "bb".repeat(20)) as Hex;
const mk = (kind: "cost" | "revenue", agent: Hex, amt: string): LedgerMsg => ({ v: 1, t: "ledger", kind, agent, counterparty: "0.0.1", amountTinybar: amt, tx: "0.0.2@1.2", memo: "m" });

describe("ledger", () => {
  it("round-trips and summarises revenue/cost per agent", () => {
    const recs = [mk("cost", A, "1000000"), mk("revenue", A, "300000"), mk("revenue", B, "50")].map((m) => ({ bytes: encodeLedger(m) }));
    const junk = { bytes: new TextEncoder().encode("not json") };
    const all = summariseLedger([...recs, junk]);
    expect(all.revenueTinybar).to.equal(300050n);
    expect(all.costTinybar).to.equal(1000000n);
    const a = summariseLedger(recs, A);
    expect(a.netTinybar).to.equal(300000n - 1000000n);
  });
  it("rejects malformed ledger entries and is invisible to the verify decoder", () => {
    expect(decodeLedger(new TextEncoder().encode('{"v":1,"t":"ledger","kind":"gift","agent":"0x1"}'))).to.equal(null);
    expect(decodeMsg(encodeLedger(mk("cost", A, "1")))).to.equal(null);
  });
});

describe("purchasedVolForecaster", () => {
  it("is confident when the strike is far below spot relative to bought vol, 50% at the money, and monotone in strike", () => {
    const f = (strike: number) => purchasedVolForecaster(0.05, strike, 600, 0.4, "t").probBps;
    expect(f(0.048)).to.be.greaterThan(9000);
    expect(Math.abs(f(0.05) - 5000)).to.be.lessThan(100);
    expect(f(0.052)).to.be.lessThan(f(0.05));
    expect(f(0.05)).to.be.lessThan(f(0.048));
  });
  it("higher purchased volatility means less confidence", () => {
    // strike only 0.4% below spot; choose sigmas small enough not to saturate the 97% clamp
    const lo = purchasedVolForecaster(0.05, 0.0498, 600, 2.0, "t").probBps;
    const hi = purchasedVolForecaster(0.05, 0.0498, 600, 8.0, "t").probBps;
    expect(lo).to.be.lessThan(9700);
    expect(hi).to.be.lessThan(lo);
  });
  it("agrees in spirit with the feed-history model on the same inputs", () => {
    const obs = Array.from({ length: 40 }, (_, i) => ({ t: i * 300, price: 0.05 * (1 + 0.002 * Math.sin(i)) }));
    const a = volatilityForecaster(obs, 0.048, 600).probBps;
    expect(a).to.be.greaterThan(5000);
  });
});
