/**
 * Chain state here is real (Hardhat EVM running the real CrucibleArena). The HCS records are constructed by the test
 * from that run, using the production message encoder, because posting real HCS messages needs funded Hedera keys.
 * The live HCS path is covered by test/live/hcs.test.ts (skipped without HEDERA_* env).
 */
import { expect } from "chai";
import { ethers, network } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { createPublicClient, custom, type Hex } from "viem";
import { commitmentOf, newNonce, reasoningHash } from "../src/commitment";
import { encodeMsg, decodeMsg } from "../src/messages";
import { verifyAgent, formatReport } from "../src/verify";
import type { HcsRecord } from "../src/mirror";

const FEE = 1n;
const NS = 1_000_000_000n;
let seq = 0;
const rec = (m: any, tsSec: number | bigint): HcsRecord => ({ sequence: ++seq, consensusNs: BigInt(tsSec) * NS + 5n, payer: "0.0.1", runningHash: "x", bytes: encodeMsg(m) });

async function scenario() {
  seq = 0;
  const [op, alice, acc] = await ethers.getSigners();
  const arena = await (await ethers.getContractFactory("CrucibleArena")).deploy(op.address, [0n, 1500n], [5n, 25n], 1, -1000n);
  const feed = await (await ethers.getContractFactory("TestAggregator")).deploy();
  await arena.connect(alice).register(acc.address, "uaid", "alice.crucible.eth");
  const now = await time.latest();
  const cd = now + 100, rd = now + 200, ra = now + 300;
  await arena.createRound("q", await feed.getAddress(), 2000n, cd, ra - 50, ra, FEE);
  void rd;
  const reasoning = "Funding rate flipped positive and spot is above strike with 3 days left.";
  const d = { roundId: 1n, agent: alice.address as Hex, probBps: 9000, reasoning, nonce: newNonce() };
  const commitment = commitmentOf(d);
  await arena.connect(alice).commit(1, commitment, { value: FEE });
  const commitTs = await time.latest();
  await time.increaseTo(cd);
  await arena.connect(alice).reveal(1, 9000, reasoningHash(reasoning), d.nonce);
  const revealTs = await time.latest();
  await feed.push(1, 1900n);
  await time.increaseTo(ra);
  await feed.push(2, 2100n);
  await arena.resolve(1, 2);
  await arena.settle(1, alice.address);
  const client = createPublicClient({ transport: custom(network.provider as any) }) as any;
  const base = {
    commit: { v: 1, t: "commit", round: "1", agent: alice.address, commitment },
    reveal: { v: 1, t: "reveal", round: "1", agent: alice.address, probBps: 9000, reasoning, nonce: d.nonce },
  };
  return { arena, alice, client, base, commitTs, revealTs, cd, ra };
}

describe("verify (recompute rating from HCS + chain)", () => {
  it("VERIFIES an honest record and equals on-chain rating", async () => {
    const s = await scenario();
    const report = await verifyAgent({ client: s.client, arena: await s.arena.getAddress() as Hex, agent: s.alice.address as Hex,
      records: [rec(s.base.commit, s.commitTs), rec(s.base.reveal, s.revealTs)] });
    console.log(formatReport(report));
    expect(report.ok).to.equal(true);
    expect(report.recomputedRating).to.equal(2400n);
    expect(report.onChainRating).to.equal(2400n);
  });

  it("FAILS when reasoning was altered after the fact", async () => {
    const s = await scenario();
    const tampered = { ...s.base.reveal, reasoning: "I always knew it would go up." };
    const report = await verifyAgent({ client: s.client, arena: await s.arena.getAddress() as Hex, agent: s.alice.address as Hex,
      records: [rec(s.base.commit, s.commitTs), rec(tampered, s.revealTs)] });
    expect(report.ok).to.equal(false);
    expect(report.rounds[0].checks.find((c) => c.name === "hcs reveal recomputes to commitment")!.ok).to.equal(false);
  });

  it("lists a never-resolved round but does not let it decide the verdict", async () => {
    const s = await scenario();
    const feedAddr = await (await ethers.getContractFactory("TestAggregator")).deploy().then((f) => f.getAddress());
    const now = await time.latest();
    await s.arena.createRound("abandoned", feedAddr, 2000n, now + 100, now + 150, now + 200, FEE);
    const d = { roundId: 2n, agent: s.alice.address as Hex, probBps: 7000, reasoning: "x", nonce: newNonce() };
    await s.arena.connect(s.alice).commit(2, commitmentOf(d), { value: FEE }); // on-chain only: the server stopped before the HCS post
    const report = await verifyAgent({ client: s.client, arena: await s.arena.getAddress() as Hex, agent: s.alice.address as Hex,
      records: [rec(s.base.commit, s.commitTs), rec(s.base.reveal, s.revealTs)] });
    expect(report.ok).to.equal(true);
    const r2 = report.rounds.find((r) => r.roundId === 2n)!;
    expect(r2.counted).to.equal(false);
    expect(r2.checks.find((c) => c.name === "hcs commit matches on-chain commitment")!.ok).to.equal(false); // still reported
  });

  it("FAILS when the HCS commit is missing (no independent timestamp)", async () => {
    const s = await scenario();
    const report = await verifyAgent({ client: s.client, arena: await s.arena.getAddress() as Hex, agent: s.alice.address as Hex,
      records: [rec(s.base.reveal, s.revealTs)] });
    expect(report.ok).to.equal(false);
  });

  it("FAILS when HCS commit was stamped after the commit deadline", async () => {
    const s = await scenario();
    const report = await verifyAgent({ client: s.client, arena: await s.arena.getAddress() as Hex, agent: s.alice.address as Hex,
      records: [rec(s.base.commit, s.cd + 5), rec(s.base.reveal, s.revealTs)] });
    expect(report.rounds[0].checks.find((c) => c.name.startsWith("hcs commit consensus"))!.ok).to.equal(false);
    expect(report.ok).to.equal(false);
  });

  it("FAILS when the reveal leaked on HCS before the commit deadline", async () => {
    const s = await scenario();
    const report = await verifyAgent({ client: s.client, arena: await s.arena.getAddress() as Hex, agent: s.alice.address as Hex,
      records: [rec(s.base.commit, s.commitTs), rec(s.base.reveal, s.cd - 10)] });
    expect(report.ok).to.equal(false);
  });

  it("ignores spam and spoofed messages from other payers/agents", async () => {
    const s = await scenario();
    const [, , , bob] = await ethers.getSigners();
    const spam: HcsRecord = { sequence: 0, consensusNs: 1n, payer: "0.0.9", runningHash: "x", bytes: new TextEncoder().encode("not json") };
    const spoof = rec({ ...s.base.reveal, agent: bob.address, probBps: 0 }, s.revealTs);
    const report = await verifyAgent({ client: s.client, arena: await s.arena.getAddress() as Hex, agent: s.alice.address as Hex,
      records: [spam, spoof, rec(s.base.commit, s.commitTs), rec(s.base.reveal, s.revealTs)] });
    expect(report.ok).to.equal(true);
  });

  it("message codec rejects malformed and oversized input", () => {
    expect(decodeMsg(new TextEncoder().encode('{"v":2}'))).to.equal(null);
    expect(decodeMsg(new Uint8Array([0xff, 0xfe]))).to.equal(null);
    expect(() => encodeMsg({ v: 1, t: "reveal", round: "1", agent: ("0x" + "11".repeat(20)) as Hex, probBps: 1, reasoning: "x".repeat(1100), nonce: ("0x" + "22".repeat(32)) as Hex })).to.throw(/limit/);
  });
});
