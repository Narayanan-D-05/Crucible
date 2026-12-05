import { expect } from "chai";
import { fetchTopic } from "../src/mirror";

// Hits the real public Hedera testnet mirror node (no auth). Finds a live topic dynamically; nothing is hard-coded.
describe("mirror reader (real Hedera testnet)", function () {
  it("reads a real topic, ordered, with decoded bytes and monotone consensus time", async () => {
    const tx: any = await (await fetch("https://testnet.mirrornode.hedera.com/api/v1/transactions?transactiontype=CONSENSUSSUBMITMESSAGE&limit=1&order=desc")).json();
    const topic = tx.transactions[0].entity_id as string;
    const recs = await fetchTopic(topic, undefined, 25, 2);
    expect(recs.length).to.be.greaterThan(0);
    for (let i = 1; i < recs.length; i++) {
      expect(recs[i].sequence).to.be.greaterThan(recs[i - 1].sequence);
      expect(recs[i].consensusNs >= recs[i - 1].consensusNs).to.equal(true);
    }
    expect(recs[0].bytes).to.be.instanceOf(Uint8Array);
    expect(recs[0].consensusNs > 1_600_000_000n * 1_000_000_000n).to.equal(true);
  });

  it("returns an empty list for an empty topic and throws on unknown topic", async () => {
    expect(await fetchTopic("0.0.1")).to.deep.equal([]);
    let threw = false;
    try { await fetchTopic("not-a-topic"); } catch { threw = true; }
    expect(threw).to.equal(true);
  });
});
