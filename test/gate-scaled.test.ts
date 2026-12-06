import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { commitmentOf, newNonce, reasoningHash } from "../src/commitment";

// Real arena, real rounds, no stand-ins. Units are arbitrary but consistent between the arena and the gate.
const U = (n: number) => BigInt(n) * 1_000_000n;
const TIERS = { minRating: [0n, 1500n, 4000n], ceiling: [U(1), U(5), U(25)] };
const STEP = U(5), PER = 1000n, CAP = U(60);
const FEE = ethers.parseEther("0.01");
let feedId = 100n;

async function setup() {
  const [op, alice, bob, accA, accB, sink] = await ethers.getSigners();
  const arena = await (await ethers.getContractFactory("CrucibleArena")).deploy(op.address, TIERS.minRating, TIERS.ceiling, 2, -1000n);
  const feed = await (await ethers.getContractFactory("TestAggregator")).deploy();
  await arena.connect(alice).register(accA.address, "uaid:a", "a.eth");
  await arena.connect(bob).register(accB.address, "uaid:b", "b.eth");
  const gate = await (await ethers.getContractFactory("MandateGateScaled")).deploy(await arena.getAddress(), STEP, PER, CAP);
  return { op, alice, bob, accA, accB, sink, arena, feed, gate };
}

/** One round that alice (99% sure) plays. Right: +2,499 rating. Wrong: -7,301. */
async function winRound(c: Awaited<ReturnType<typeof setup>>, right = true) {
  const now = await time.latest();
  const cd = now + 100, rd = now + 200, ra = now + 300;
  await c.arena.createRound("q", await c.feed.getAddress(), 2000n, cd, rd, ra, FEE);
  const id = await c.arena.roundCount();
  const d = { roundId: id, agent: c.alice.address as `0x${string}`, probBps: 9900, reasoning: "sure", nonce: newNonce() };
  await c.arena.connect(c.alice).commit(id, commitmentOf(d), { value: FEE });
  await time.increaseTo(cd);
  await c.arena.connect(c.alice).reveal(id, d.probBps, reasoningHash(d.reasoning), d.nonce);
  const a = feedId++, b = feedId++;
  await c.feed.push(a, 1900n);
  await time.increaseTo(ra);
  await c.feed.push(b, right ? 2100n : 1900n);
  await c.arena.resolve(id, b);
  await c.arena.settle(id, c.alice.address);
}

describe("MandateGateScaled", () => {
  it("equals the arena's tier ceiling below the top tier", async () => {
    const c = await setup();
    expect(await c.gate.ceilingOf(c.alice.address)).to.equal(U(1));      // rating 0
    await winRound(c);                                                    // 2,499: tier 1
    expect(await c.arena.mandateOf(c.alice.address)).to.equal(U(5));
    expect(await c.gate.ceilingOf(c.alice.address)).to.equal(U(5));
  });

  it("keeps rising with the rating above the top tier, then stops at the cap", async () => {
    const c = await setup();
    await winRound(c); await winRound(c);                                 // 4,998: top tier, 998 above the threshold
    expect(await c.arena.mandateOf(c.alice.address)).to.equal(U(25));
    expect(await c.gate.ceilingOf(c.alice.address)).to.equal(U(25));      // arena's own ceiling is stuck here ...
    await winRound(c);                                                    // 7,497: 3,497 above => 3 steps
    expect(await c.arena.mandateOf(c.alice.address)).to.equal(U(25));
    expect(await c.gate.ceilingOf(c.alice.address)).to.equal(U(25) + 3n * STEP); // ... the gate's keeps moving
    await winRound(c); await winRound(c);                                 // 12,495: 8 steps => 65, capped at 60
    expect(await c.gate.ceilingOf(c.alice.address)).to.equal(CAP);
  });

  it("refuses a spend above the scaled ceiling and clears one at it", async () => {
    const c = await setup();
    for (let i = 0; i < 3; i++) await winRound(c);                        // ceiling 40
    const ceiling = await c.gate.ceilingOf(c.alice.address);
    expect(ceiling).to.equal(U(40));
    await c.gate.connect(c.op).deposit(c.accA.address, { value: ceiling * 2n });
    await expect(c.gate.connect(c.accA).spend(c.sink.address, ceiling + 1n))
      .to.be.revertedWithCustomError(c.gate, "ExceedsMandate").withArgs(ceiling + 1n, ceiling);
    await expect(() => c.gate.connect(c.accA).spend(c.sink.address, ceiling)).to.changeEtherBalance(c.sink, ceiling);
  });

  it("falls again when a confident mistake lowers the rating", async () => {
    const c = await setup();
    for (let i = 0; i < 5; i++) await winRound(c);                        // 12,495 => capped at 60
    expect(await c.gate.ceilingOf(c.alice.address)).to.equal(CAP);
    await winRound(c, false);                                             // -7,301 => 5,194: 1,194 above => 1 step
    expect((await c.arena.agents(c.alice.address))[2]).to.equal(5194n);
    expect(await c.gate.ceilingOf(c.alice.address)).to.equal(U(25) + STEP);
    await winRound(c, false);                                             // -2,107: back to the bottom tier
    expect(await c.gate.ceilingOf(c.alice.address)).to.equal(U(1));
  });

  it("drops the spendable amount with the rating, and the old amount is refused", async () => {
    const c = await setup();
    for (let i = 0; i < 3; i++) await winRound(c);                        // ceiling 40
    const high = await c.gate.ceilingOf(c.alice.address);
    await c.gate.connect(c.op).deposit(c.accA.address, { value: high * 2n });
    await winRound(c, false);                                             // 196: tier 0
    const low = await c.gate.ceilingOf(c.alice.address);
    expect(low).to.be.lessThan(high);
    await expect(c.gate.connect(c.accA).spend(c.sink.address, high))
      .to.be.revertedWithCustomError(c.gate, "ExceedsMandate").withArgs(high, low);
  });

  it("is zero for an agent that is not active, and for an account that is no agent's", async () => {
    const c = await setup();
    expect(await c.gate.ceilingOf(c.op.address)).to.equal(0n);
    await expect(c.gate.connect(c.op).spend(c.sink.address, 1n)).to.be.revertedWithCustomError(c.gate, "NotAnAgentAccount");
  });

  it("rejects nonsense parameters", async () => {
    const c = await setup();
    const F = await ethers.getContractFactory("MandateGateScaled");
    await expect(F.deploy(await c.arena.getAddress(), STEP, 0n, CAP)).to.be.revertedWithCustomError(F, "BadParameters");
    await expect(F.deploy(await c.arena.getAddress(), STEP, PER, 0n)).to.be.revertedWithCustomError(F, "BadParameters");
  });
});
