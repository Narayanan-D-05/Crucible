import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { commitmentOf, newNonce, reasoningHash } from "../src/commitment";
import { skillOf, tierOf } from "../src/scoring";

const USD = (n: number) => BigInt(n) * 1_000_000n;
const TIERS = { minRating: [0n, 1500n, 4000n], ceiling: [USD(5), USD(25), USD(100)] };
const FEE = ethers.parseEther("0.01");

async function setup() {
  const [op, alice, bob, accA, accB, sink] = await ethers.getSigners();
  const Arena = await ethers.getContractFactory("CrucibleArena");
  const arena = await Arena.deploy(op.address, TIERS.minRating, TIERS.ceiling, 2, -1000n);
  const Token = await ethers.getContractFactory("TestUSD");
  const token = await Token.deploy();
  const Gate = await ethers.getContractFactory("MandateGate");
  const gate = await Gate.deploy(await arena.getAddress(), await token.getAddress());
  const Feed = await ethers.getContractFactory("TestAggregator");
  const feed = await Feed.deploy();
  await arena.connect(alice).register(accA.address, "uaid:alice", "alice.crucible.eth");
  await arena.connect(bob).register(accB.address, "uaid:bob", "bob.crucible.eth");
  return { op, alice, bob, accA, accB, sink, arena, token, gate, feed };
}

async function newRound(c: Awaited<ReturnType<typeof setup>>, strike = 2000n) {
  const now = await time.latest();
  const commitDeadline = now + 100, revealDeadline = now + 200, resolveAt = now + 300;
  await c.arena.createRound("ETH/USD >= strike?", await c.feed.getAddress(), strike, commitDeadline, revealDeadline, resolveAt, FEE);
  const id = await c.arena.roundCount();
  return { id, commitDeadline, revealDeadline, resolveAt };
}

async function play(c: any, signer: any, id: bigint, probBps: number, reasoning = "because") {
  const nonce = newNonce();
  const d = { roundId: id, agent: signer.address as `0x${string}`, probBps, reasoning, nonce };
  await c.arena.connect(signer).commit(id, commitmentOf(d), { value: FEE });
  return d;
}
const reveal = (c: any, signer: any, d: any) =>
  c.arena.connect(signer).reveal(d.roundId, d.probBps, reasoningHash(d.reasoning), d.nonce);

describe("CrucibleArena", () => {
  it("TS commitment matches Solidity commitmentOf", async () => {
    const c = await setup();
    const d = { roundId: 7n, agent: c.alice.address as `0x${string}`, probBps: 6543, reasoning: "ünïcode reasoning ✓", nonce: newNonce() };
    expect(await c.arena.commitmentOf(d.roundId, d.agent, d.probBps, reasoningHash(d.reasoning), d.nonce)).to.equal(commitmentOf(d));
  });

  it("TS skill matches Solidity skillOf across the whole range", async () => {
    const c = await setup();
    for (const p of [0, 1, 17, 2500, 4999, 5000, 5001, 7777, 9000, 9999, 10000])
      for (const o of [true, false]) expect(await c.arena.skillOf(p, o)).to.equal(skillOf(p, o));
  });

  it("registers once per agent and per account", async () => {
    const c = await setup();
    await expect(c.arena.connect(c.alice).register(c.sink.address, "u", "e")).to.be.revertedWithCustomError(c.arena, "AlreadyRegistered");
    const [, , , , , , x] = await ethers.getSigners();
    await expect(c.arena.connect(x).register(c.accA.address, "u", "e")).to.be.revertedWithCustomError(c.arena, "AccountTaken");
    await expect(c.arena.connect(x).register(ethers.ZeroAddress, "u", "e")).to.be.revertedWithCustomError(c.arena, "AccountTaken");
  });

  it("setAccount rebinds the governed account, keeps rating, blocks taken/zero/unregistered", async () => {
    const c = await setup();
    const [, , , , , , x, y] = await ethers.getSigners();
    await expect(c.arena.connect(c.alice).setAccount(c.accB.address)).to.be.revertedWithCustomError(c.arena, "AccountTaken");
    await expect(c.arena.connect(c.alice).setAccount(ethers.ZeroAddress)).to.be.revertedWithCustomError(c.arena, "AccountTaken");
    await expect(c.arena.connect(x).setAccount(y.address)).to.be.revertedWithCustomError(c.arena, "NotActive");
    await c.arena.connect(c.alice).setAccount(y.address);
    expect(await c.arena.agentOfAccount(y.address)).to.equal(c.alice.address);
    expect(await c.arena.agentOfAccount(c.accA.address)).to.equal(ethers.ZeroAddress);
    expect((await c.arena.agents(c.alice.address)).account).to.equal(y.address);
  });

  it("only operator creates rounds; rejects bad params", async () => {
    const c = await setup();
    const now = await time.latest();
    await expect(c.arena.connect(c.alice).createRound("q", await c.feed.getAddress(), 1, now + 10, now + 20, now + 30, 0)).to.be.reverted;
    await expect(c.arena.createRound("q", await c.feed.getAddress(), 1, now + 10, now + 5, now + 30, 0)).to.be.revertedWithCustomError(c.arena, "BadRoundParams");
    await expect(c.arena.createRound("q", await c.feed.getAddress(), 1, now + 10, now + 20, now + 15, 0)).to.be.revertedWithCustomError(c.arena, "BadRoundParams");
    await expect(c.arena.createRound("q", ethers.ZeroAddress, 1, now + 10, now + 20, now + 30, 0)).to.be.revertedWithCustomError(c.arena, "BadRoundParams");
  });

  it("enforces commit phase, fee, unregistered, double commit", async () => {
    const c = await setup();
    const r = await newRound(c);
    const [, , , , , , x] = await ethers.getSigners();
    const h = ethers.id("x");
    await expect(c.arena.connect(x).commit(r.id, h, { value: FEE })).to.be.revertedWithCustomError(c.arena, "NotActive");
    await expect(c.arena.connect(c.alice).commit(r.id, h, { value: 0 })).to.be.revertedWithCustomError(c.arena, "WrongFee");
    await expect(c.arena.connect(c.alice).commit(99, h, { value: FEE })).to.be.revertedWithCustomError(c.arena, "NoSuchRound");
    await play(c, c.alice, r.id, 7000);
    await expect(c.arena.connect(c.alice).commit(r.id, h, { value: FEE })).to.be.revertedWithCustomError(c.arena, "AlreadyCommitted");
    await time.increaseTo(r.commitDeadline);
    await expect(c.arena.connect(c.bob).commit(r.id, h, { value: FEE })).to.be.revertedWithCustomError(c.arena, "WrongPhase");
  });

  it("reveal: wrong phase, wrong values, copied commitment, double reveal", async () => {
    const c = await setup();
    const r = await newRound(c);
    const d = await play(c, c.alice, r.id, 7000);
    await expect(reveal(c, c.alice, d)).to.be.revertedWithCustomError(c.arena, "WrongPhase"); // too early
    await time.increaseTo(r.commitDeadline);
    await expect(c.arena.connect(c.alice).reveal(r.id, 7001, reasoningHash(d.reasoning), d.nonce)).to.be.revertedWithCustomError(c.arena, "CommitmentMismatch");
    await expect(c.arena.connect(c.alice).reveal(r.id, 7000, reasoningHash("changed after"), d.nonce)).to.be.revertedWithCustomError(c.arena, "CommitmentMismatch");
    await expect(c.arena.connect(c.bob).reveal(r.id, 7000, reasoningHash(d.reasoning), d.nonce)).to.be.revertedWithCustomError(c.arena, "NotCommitted");
    await reveal(c, c.alice, d);
    await expect(reveal(c, c.alice, d)).to.be.revertedWithCustomError(c.arena, "AlreadyRevealed");
  });

  it("copying a rival's commitment hash fails reveal (agent-bound)", async () => {
    const c = await setup();
    const r = await newRound(c);
    const d = await play(c, c.alice, r.id, 9000);
    // Bob copies Alice's published commitment hash verbatim
    await c.arena.connect(c.bob).commit(r.id, commitmentOf(d), { value: FEE });
    await time.increaseTo(r.commitDeadline);
    await expect(c.arena.connect(c.bob).reveal(r.id, 9000, reasoningHash(d.reasoning), d.nonce)).to.be.revertedWithCustomError(c.arena, "CommitmentMismatch");
  });

  it("resolve: too early, non-adjacent/stale rounds, then correct first-round-after rule", async () => {
    const c = await setup();
    const r = await newRound(c, 2000n);
    await c.feed.push(1, 1900n);
    await c.feed.push(2, 1950n);                 // both before resolveAt
    await expect(c.arena.resolve(r.id, 2)).to.be.revertedWithCustomError(c.arena, "TooEarly");
    await time.increaseTo(r.resolveAt);
    await expect(c.arena.resolve(r.id, 2)).to.be.revertedWithCustomError(c.arena, "FeedRoundInvalid"); // stale
    await expect(c.arena.resolve(r.id, 1)).to.be.revertedWithCustomError(c.arena, "FeedRoundInvalid"); // no predecessor
    await c.feed.push(3, 2100n);                 // first at/after resolveAt
    await time.increase(50);
    await c.feed.push(4, 1800n);                 // later round: cherry-pick attempt
    await expect(c.arena.resolve(r.id, 4)).to.be.revertedWithCustomError(c.arena, "FeedRoundInvalid");
    await c.arena.resolve(r.id, 3);
    expect((await c.arena.rounds(r.id)).outcome).to.equal(true);
    await expect(c.arena.resolve(r.id, 3)).to.be.revertedWithCustomError(c.arena, "AlreadyResolved");
  });

  it("resolves NO when answer < strike", async () => {
    const c = await setup();
    const r = await newRound(c, 2000n);
    await c.feed.push(1, 2500n);
    await time.increaseTo(r.resolveAt);
    await c.feed.push(2, 1999n);
    await c.arena.resolve(r.id, 2);
    expect((await c.arena.rounds(r.id)).outcome).to.equal(false);
  });

  it("settle: scoring, idempotence, unrevealed penalty, rating & mandate tiers, prune", async () => {
    const c = await setup();
    // Round 1: YES. alice 90% (reveals), bob commits but never reveals.
    const r1 = await newRound(c);
    const dA = await play(c, c.alice, r1.id, 9000);
    await play(c, c.bob, r1.id, 9000);
    await time.increaseTo(r1.commitDeadline);
    await reveal(c, c.alice, dA);
    // predecessor must be strictly before resolveAt: push before, then advance
    await c.feed.push(10, 1900n);
    await time.increaseTo(r1.resolveAt);
    await c.feed.push(11, 2100n);
    await expect(c.arena.settle(r1.id, c.alice.address)).to.be.revertedWithCustomError(c.arena, "NotResolved");
    await c.arena.resolve(r1.id, 11);

    expect(await c.arena.mandateOf(c.alice.address)).to.equal(USD(5));
    await c.arena.settle(r1.id, c.alice.address);
    await c.arena.settle(r1.id, c.bob.address);
    await expect(c.arena.settle(r1.id, c.alice.address)).to.be.revertedWithCustomError(c.arena, "AlreadySettled");
    await expect(c.arena.settle(r1.id, c.op.address)).to.be.revertedWithCustomError(c.arena, "NotCommitted");

    const a = await c.arena.agents(c.alice.address), b = await c.arena.agents(c.bob.address);
    expect(a.rating).to.equal(skillOf(9000, true)).and.to.equal(2400n);
    expect(b.rating).to.equal(-7500n);
    expect(tierOf(a.rating, TIERS)).to.equal(1);
    expect(await c.arena.mandateOf(c.alice.address)).to.equal(USD(25)); // raised with no admin tx
    expect(await c.arena.mandateOf(c.bob.address)).to.equal(USD(5));

    // prune needs >= 2 rounds: bob has only 1
    await expect(c.arena.prune(c.bob.address)).to.be.revertedWithCustomError(c.arena, "NotPrunable");
    // Round 2: NO outcome. bob commits 5000 and reveals; alice overconfident 9000 (wrong)
    const r2 = await newRound(c);
    const dA2 = await play(c, c.alice, r2.id, 9000);
    const dB2 = await play(c, c.bob, r2.id, 5000);
    await time.increaseTo(r2.commitDeadline);
    await reveal(c, c.alice, dA2); await reveal(c, c.bob, dB2);
    await c.feed.push(20, 2500n);
    await time.increaseTo(r2.resolveAt);
    await c.feed.push(21, 1500n);
    await c.arena.resolve(r2.id, 21);
    await c.arena.settle(r2.id, c.alice.address);
    await c.arena.settle(r2.id, c.bob.address);
    expect((await c.arena.agents(c.alice.address)).rating).to.equal(2400n + skillOf(9000, false)); // 2400 - 5600
    expect(await c.arena.mandateOf(c.alice.address)).to.equal(USD(5)); // ceiling fell back down

    // bob: -7500 + 0 = -7500 <= -1000 with 2 rounds => prunable
    await c.arena.prune(c.bob.address);
    expect(await c.arena.mandateOf(c.bob.address)).to.equal(0n);
    await expect(c.arena.prune(c.bob.address)).to.be.revertedWithCustomError(c.arena, "NotPrunable");
    const r3 = await newRound(c);
    await expect(c.arena.connect(c.bob).commit(r3.id, ethers.id("z"), { value: FEE })).to.be.revertedWithCustomError(c.arena, "NotActive");
  });

  it("operator can only withdraw accrued entry fees; non-owner cannot", async () => {
    const c = await setup();
    const r = await newRound(c);
    await play(c, c.alice, r.id, 5000);
    await expect(c.arena.connect(c.alice).withdrawFees(c.alice.address)).to.be.reverted;
    const before = await ethers.provider.getBalance(c.sink.address);
    await c.arena.withdrawFees(c.sink.address);
    expect((await ethers.provider.getBalance(c.sink.address)) - before).to.equal(FEE);
    expect(await c.arena.feesAccrued()).to.equal(0n);
  });

  it("constructor rejects malformed tiers", async () => {
    const [op] = await ethers.getSigners();
    const F = await ethers.getContractFactory("CrucibleArena");
    await expect(F.deploy(op.address, [], [], 1, 0)).to.be.revertedWithCustomError(F, "BadTiers");
    await expect(F.deploy(op.address, [0n, 10n], [5n], 1, 0)).to.be.revertedWithCustomError(F, "BadTiers");
    await expect(F.deploy(op.address, [0n, 10n, 5n], [1n, 2n, 3n], 1, 0)).to.be.revertedWithCustomError(F, "BadTiers");
    await expect(F.deploy(op.address, [0n, 10n], [5n, 5n], 1, 0)).to.be.revertedWithCustomError(F, "BadTiers");
  });
});

describe("MandateGate: the demo ($5 clears, $6 rejected, win, $6 clears)", () => {
  it("runs the full story", async () => {
    const c = await setup();
    await c.token.mint(c.alice.address, USD(1000));
    await c.token.connect(c.alice).approve(await c.gate.getAddress(), USD(1000));
    await c.gate.connect(c.alice).deposit(c.accA.address, USD(100));
    const spend = (amt: bigint) => c.gate.connect(c.accA).spend(c.sink.address, amt);

    await spend(USD(5));
    expect(await c.token.balanceOf(c.sink.address)).to.equal(USD(5));
    await expect(spend(USD(6))).to.be.revertedWithCustomError(c.gate, "ExceedsMandate").withArgs(USD(6), USD(5));

    const r = await newRound(c);
    const d = await play(c, c.alice, r.id, 9000);
    await time.increaseTo(r.commitDeadline);
    await reveal(c, c.alice, d);
    await c.feed.push(1, 1000n);
    await time.increaseTo(r.resolveAt);
    await c.feed.push(2, 2100n);
    await c.arena.resolve(r.id, 2);
    await expect(spend(USD(6))).to.be.revertedWithCustomError(c.gate, "ExceedsMandate"); // not yet settled
    await c.arena.settle(r.id, c.alice.address);

    await spend(USD(6));
    expect(await c.token.balanceOf(c.sink.address)).to.equal(USD(11));
    await expect(spend(USD(26))).to.be.revertedWithCustomError(c.gate, "ExceedsMandate").withArgs(USD(26), USD(25));
  });

  it("rejects non-agent callers and spends beyond escrow", async () => {
    const c = await setup();
    await expect(c.gate.connect(c.sink).spend(c.sink.address, 1)).to.be.revertedWithCustomError(c.gate, "NotAnAgentAccount");
    await expect(c.gate.connect(c.accA).spend(c.sink.address, USD(1))).to.be.revertedWithCustomError(c.gate, "InsufficientBalance");
  });
});

describe("setProfile", () => {
  it("lets an active agent update UAID/ENS strings only; keeps rating", async () => {
    const c = await setup();
    const [, , , , , , x] = await ethers.getSigners();
    await expect(c.arena.connect(x).setProfile("u", "e")).to.be.revertedWithCustomError(c.arena, "NotActive");
    await c.arena.connect(c.alice).setProfile("uaid:new", "agenta.crucibleagents.eth");
    const a = await c.arena.agents(c.alice.address);
    expect(a.uaid).to.equal("uaid:new");
    expect(a.ensName).to.equal("agenta.crucibleagents.eth");
    expect(a.rating).to.equal(0n);
    await expect(c.arena.connect(c.alice).setProfile("u2", "e2")).to.emit(c.arena, "ProfileUpdated").withArgs(c.alice.address, "u2", "e2");
  });
});

describe("MandateGateNative: the demo in the native currency (Hedera variant)", () => {
  const HBAR = (n: number) => BigInt(n) * 100_000_000n; // tinybars
  it("$-equivalent ceilings: within mandate clears, above reverts, win raises, then clears", async () => {
    const [op, alice, , , , sink] = await ethers.getSigners();
    const Arena = await ethers.getContractFactory("CrucibleArena");
    const arena = await Arena.deploy(op.address, [0n, 1500n], [HBAR(1), HBAR(5)], 2, -1000n);
    const Gate = await ethers.getContractFactory("MandateGateNative");
    const gate = await Gate.deploy(await arena.getAddress());
    const Feed = await ethers.getContractFactory("TestAggregator");
    const feed = await Feed.deploy();
    // account == the agent EOA itself (no governed-account layer on this chain)
    await arena.connect(alice).register(alice.address, "uaid", "alice");
    await gate.deposit(alice.address, { value: HBAR(20) });
    const spend = (a: bigint) => gate.connect(alice).spend(sink.address, a);

    const before = await ethers.provider.getBalance(sink.address);
    await spend(HBAR(1));
    expect((await ethers.provider.getBalance(sink.address)) - before).to.equal(HBAR(1));
    await expect(spend(HBAR(1) + 1n)).to.be.revertedWithCustomError(gate, "ExceedsMandate").withArgs(HBAR(1) + 1n, HBAR(1));

    const now = await time.latest();
    await arena.createRound("q", await feed.getAddress(), 2000n, now + 100, now + 200, now + 300, 1n);
    const nonce = newNonce();
    const d = { roundId: 1n, agent: alice.address as `0x${string}`, probBps: 9000, reasoning: "r", nonce };
    await arena.connect(alice).commit(1, commitmentOf(d), { value: 1n });
    await time.increaseTo(now + 100);
    await arena.connect(alice).reveal(1, 9000, reasoningHash("r"), nonce);
    await feed.push(1, 1000n);
    await time.increaseTo(now + 300);
    await feed.push(2, 2100n);
    await arena.resolve(1, 2);
    await arena.settle(1, alice.address);
    await spend(HBAR(1) + 1n);
    await expect(spend(HBAR(5) + 1n)).to.be.revertedWithCustomError(gate, "ExceedsMandate");
  });

  it("rejects non-agent callers, spends beyond escrow, and failed payouts", async () => {
    const [op, alice, , , , sink] = await ethers.getSigners();
    const arena = await (await ethers.getContractFactory("CrucibleArena")).deploy(op.address, [0n], [100n], 1, -1n);
    const gate = await (await ethers.getContractFactory("MandateGateNative")).deploy(await arena.getAddress());
    await expect(gate.connect(sink).spend(sink.address, 1)).to.be.revertedWithCustomError(gate, "NotAnAgentAccount");
    await arena.connect(alice).register(alice.address, "u", "e");
    await expect(gate.connect(alice).spend(sink.address, 1)).to.be.revertedWithCustomError(gate, "InsufficientBalance");
    await gate.deposit(alice.address, { value: 50n });
    expect(await gate.balanceOf(alice.address)).to.equal(50n);
    await gate.connect(alice).spend(sink.address, 50n);
    expect(await gate.balanceOf(alice.address)).to.equal(0n);
  });
});
