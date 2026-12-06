/**
 * Runs ONE real Crucible round on Hedera testnet with three language-model agents and reports every step as an event.
 * Nothing here is simulated: transactions, HCS messages, the x402 purchase, the Chainlink resolution and the verify
 * step are the same code paths and contracts as the CLI. The language model is the only decision-maker for each forecast.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { formatEther, parseEther, type Hex } from "viem";
import { parseAbi } from "viem";
import { pub, wallet, account, arenaAbi, gateNativeAbi, feedAbi, FEED, FEED_NAME, env, loadDeployment, sleep, explorer, FEE_CONTRACT, FEE_TX_VALUE, ROOT } from "../scripts/lib";
const ceilingAbi = parseAbi(["function ceilingOf(address) view returns (uint256)"]);
import { HcsWriter } from "../src/hcs";
import { fetchTopic } from "../src/mirror";
import { commitmentOf, newNonce, reasoningHash } from "../src/commitment";
import { features, type Obs, type Features } from "../src/forecast";
import { buyVolatility, hederaAccountOf } from "../src/paidData";
import { verifyAgent } from "../src/verify";
import { decide, llmConfig, llmReady, type LlmConfig } from "./llm";
import { publishRating, verifyIdentity, etherscan } from "../src/ens";

export interface Ev { t: string; at: number; [k: string]: unknown }

const COMMIT_SEC = Number(env.LIVE_COMMIT_SEC || 75);
const REVEAL_SEC = Number(env.LIVE_REVEAL_SEC || 100);
const SPEND_TINY = 200_000_000n; // the finale action: 2 HBAR, in tinybars
const TINY = 1e8;
const MAX_REASON = 520; // an HCS message must stay under 1024 bytes

interface Persona { id: "A" | "B" | "C"; key: string; ens: string; name: string; temp: number; buysData: boolean; brief: string }
export const PERSONAS: Persona[] = [
  { id: "A", key: "AGENT_A_KEY", ens: "agenta.crucibleagents.eth", name: "Quant", temp: 0.3, buysData: true,
    brief: "You are Quant. You trust the model probability, which was computed from a longer-window volatility quote you paid the data desk for. Start from it. Move at most 8 points, and only for a concrete reason you can cite from the numbers." },
  { id: "B", key: "AGENT_B_KEY", ens: "agentb.crucibleagents.eth", name: "Trend", temp: 0.5, buysData: false,
    brief: "You are Trend. You trust momentum. Start from the model probability and lean toward the direction of the recent trend, by at most 15 points. Say which trend number you leaned on." },
  { id: "C", key: "AGENT_C_KEY", ens: "agentc.crucibleagents.eth", name: "Skeptic", temp: 0.4, buysData: false,
    brief: "You are Skeptic. You distrust point estimates from short windows. Start from the model probability and shrink it toward 50% by roughly a third. Say what makes the estimate uncertain." },
];

/** Retries a flaky network call. Public RPC and mirror endpoints fail transiently; a live round must outlast that. */
async function retry<T>(label: string, fn: () => Promise<T>, tries = 6): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; await sleep(1500 * (i + 1)); }
  }
  throw new Error(`${label} kept failing: ${String((last as any)?.shortMessage ?? (last as any)?.message ?? last)}`);
}

const SYSTEM = "You are a forecasting agent in a competition scored on calibration, so overconfidence is punished. Use only the numbers you are given; do not invent data. Write 2 short sentences of reasoning that cite specific numbers, then give your probability that the answer is YES.";

export class Live {
  history: Ev[] = [];
  listeners = new Set<(e: Ev) => void>();
  running = false;
  last: Ev | null = null;
  cfg: LlmConfig = llmConfig(env);

  emit(t: string, data: Record<string, unknown> = {}) {
    const e: Ev = { t, at: Date.now(), ...data };
    this.history.push(e);
    for (const l of this.listeners) l(e);
    return e;
  }

  async state() {
    const D = loadDeployment();
    const rows = await Promise.all(PERSONAS.map(async (p) => {
      const addr = account(p.key).address;
      const a: any = await pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "agents", args: [addr] });
      const m: any = await pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "mandateOf", args: [addr] });
      const m2: any = await pub.readContract({ address: D.gate, abi: ceilingAbi, functionName: "ceilingOf", args: [addr] });
      return { id: p.id, name: p.name, ens: p.ens, address: addr, rating: Number(a[2]), rounds: Number(a[3]), mandateHbar: Number(m2) / TINY };
    }));
    return { running: this.running, llm: { ...(await llmReady(this.cfg)), provider: this.cfg.provider, model: this.cfg.model }, agents: rows, arena: D.arena, gate: D.gate, topic: D.topicId, last: this.last };
  }

  /** The last finished round is kept on disk so a restart, or a visitor arriving between rounds, still sees a complete run. */
  private static LAST = path.join(ROOT, "deployments", "last-round.json");
  private endedAt = 0;
  constructor() {
    try {
      const saved = JSON.parse(fs.readFileSync(Live.LAST, "utf8")) as Ev[];
      if (Array.isArray(saved) && saved.some((e) => e.t === "done")) { this.history = saved; this.last = saved.find((e) => e.t === "done") ?? null; this.endedAt = saved[saved.length - 1].at; }
    } catch { /* no saved round yet */ }
  }

  /** Refuses a start that would burn the operator's testnet funds: one round at a time, a cooldown, a minimum balance. */
  async preflight() {
    if (this.running) throw new Error("a round is already running");
    const cool = Number(env.LIVE_COOLDOWN_SEC ?? 120) * 1000;
    const wait = this.endedAt + cool - Date.now();
    if (wait > 0) throw new Error(`the last round just ended; the next one can start in ${Math.ceil(wait / 1000)} s`);
    const min = Number(env.LIVE_MIN_HBAR ?? 25);
    const bal = Number(formatEther(await pub.getBalance({ address: account("DEPLOYER_KEY").address })));
    if (bal < min) throw new Error(`the operator wallet holds ${bal.toFixed(1)} HBAR, below the ${min} HBAR needed to run a round`);
  }

  start() {
    if (this.running) throw new Error("a round is already running");
    this.running = true;
    this.history = [];
    this.run()
      .catch((e) => this.emit("error", { message: String(e?.shortMessage ?? e?.message ?? e) }))
      .finally(() => {
        this.running = false;
        this.endedAt = Date.now();
        if (this.history.some((e) => e.t === "done")) fs.writeFileSync(Live.LAST, JSON.stringify(this.history));
      });
  }

  // ------------------------------------------------------------------------------------------------ helpers
  private async send(who: string, address: Hex, abi: any, fn: string, args: any[], label: string, id: string, value = 0n, gas?: bigint) {
    // Retry only errors raised BEFORE a transaction is submitted (the RPC relay failing to quote gas or rate limiting),
    // so a retry can never send the same transaction twice.
    // The relay can also answer a bare "reverted" for a call made seconds after the state it depends on was written (it checks a
    // node a little behind the chain). Calls other than createRound are safe to retry: the contract rejects duplicates.
    const preSend = fn === "createRound" ? /gas price|network fees|429|rate limit|502|503|Bad Gateway|Service Unavailable/i
      : /gas price|network fees|429|rate limit|502|503|Bad Gateway|Service Unavailable|reverted/i;
    let hash: Hex | undefined;
    for (let attempt = 0; ; attempt++) {
      try { hash = await wallet(who).writeContract({ address, abi, functionName: fn, args, value, ...(gas ? { gas } : {}) } as any); break; }
      catch (e: any) { if (attempt >= 5 || !preSend.test(String(e?.shortMessage ?? e?.message ?? e))) throw e; await sleep(2000 * (attempt + 1)); }
    }
    const rc = await retry(`${label}: waiting for the receipt`, () => pub.waitForTransactionReceipt({ hash }));
    this.emit("tx", { id, label, hash, url: explorer(hash), status: rc.status });
    if (rc.status !== "success" && !gas) throw new Error(`${label} reverted`);
    return rc;
  }
  private async chainNow() { return retry("chain time", async () => Number((await pub.getBlock()).timestamp)); }
  private async waitChain(ts: number, phase: string) {
    for (;;) {
      const n = await this.chainNow();
      if (n >= ts + 1) return;
      this.emit("tick", { phase, remaining: ts - n });
      await sleep(4000);
    }
  }
  private async history40(): Promise<Obs[]> {
    const [id] = await pub.readContract({ address: FEED, abi: feedAbi, functionName: "latestRoundData" });
    const ids = Array.from({ length: 40 }, (_, i) => id - BigInt(39 - i));
    const rows = await Promise.all(ids.map((r) => pub.readContract({ address: FEED, abi: feedAbi, functionName: "getRoundData", args: [r] })));
    return rows.map((r) => ({ t: Number(r[3]), price: Number(r[1]) / 1e8 }));
  }
  private brief(p: Persona, f: Features, q: string, source: string, windowMin: number) {
    return [
      `Question: ${q}`,
      `Spot now: $${f.spot.toFixed(5)}. Strike: $${f.strike.toFixed(5)} (${f.distPct >= 0 ? "+" : ""}${f.distPct.toFixed(2)}% from spot). Time left: ${Math.round(f.horizonSec / 60)} minutes.`,
      `Volatility (${source}): ${f.sigmaAnnual.toFixed(2)} annualised, so the expected 1 sd move over the window is ${f.sdPct.toFixed(2)}%. The strike is ${Math.abs(f.z).toFixed(2)} sd ${f.z >= 0 ? "above" : "below"} the price.`,
      `Model probability of YES: ${(f.pBase * 100).toFixed(1)}%.`,
      `Recent trend: ${f.change1hPct >= 0 ? "+" : ""}${f.change1hPct.toFixed(2)}% over the last hour, ${f.trend10 >= 0 ? "+" : ""}${f.trend10.toFixed(2)}% over the last 10 feed updates.`,
      `Estimation window: the last 40 Chainlink updates, about ${windowMin} minutes. Do not state any number that is not listed above.`,
      p.brief,
    ].join("\n");
  }

  // ------------------------------------------------------------------------------------------------ the round
  private async run() {
    const D = loadDeployment();
    const hcs = new HcsWriter("testnet", env.HEDERA_ACCOUNT_ID, env.HEDERA_PRIVATE_KEY);
    try {
      const ready = await llmReady(this.cfg);
      if (!ready.ok) throw new Error(`language model not ready: ${ready.detail}`);
      this.emit("phase", { phase: "setup", detail: `Three agents, one real round. Model: ${this.cfg.model}` });
      // agents pay real gas and fees; the operator keeps their wallets topped up so a round never stalls halfway
      for (const p of PERSONAS) {
        const addr = account(p.key).address as Hex;
        if ((await pub.getBalance({ address: addr })) < parseEther("3")) {
          const h = await wallet("DEPLOYER_KEY").sendTransaction({ to: addr, value: parseEther("4") } as any);
          await pub.waitForTransactionReceipt({ hash: h });
          this.emit("tx", { id: p.id, label: "operator topped up gas (4 HBAR)", hash: h, url: explorer(h), status: "success" });
        }
      }
      const before = (await this.state()).agents;
      this.emit("agents", { agents: before });

      // ---- the operator opens a round on a live Chainlink price, with a strike close to the money
      const obs = await this.history40();
      const spot = obs[obs.length - 1].price;
      const factor = [0.995, 1, 1.005][Math.floor(Math.random() * 3)];
      const strike = BigInt(Math.round(spot * factor * 1e4)) * 10_000n;
      const strikeUsd = Number(strike) / 1e8;
      const t0 = await this.chainNow();
      const commitDeadline = t0 + COMMIT_SEC, revealDeadline = commitDeadline + REVEAL_SEC, resolveAt = revealDeadline;
      const question = `Will Chainlink ${FEED_NAME} be at or above $${strikeUsd} at ${new Date(resolveAt * 1000).toISOString().slice(11, 16)} UTC?`;
      this.emit("phase", { phase: "round", detail: "The operator opens a round on a live Chainlink feed." });
      await this.send("DEPLOYER_KEY", D.arena, arenaAbi, "createRound", [question, FEED, strike, BigInt(commitDeadline), BigInt(revealDeadline), BigInt(resolveAt), FEE_CONTRACT], "open round", "operator");
      const roundId = (await pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "roundCount" })) as bigint;
      this.emit("round", { roundId: Number(roundId), question, spot, strike: strikeUsd, factor, commitDeadline, revealDeadline, resolveAt });

      // ---- each agent: gather inputs, think (streamed), then seal its forecast on-chain and on HCS
      this.emit("phase", { phase: "think", detail: "Each agent reads the market and reasons. Nothing is shared between them." });
      const plays: { p: Persona; addr: Hex; probBps: number; reasoning: string; nonce: Hex }[] = [];
      await Promise.all(PERSONAS.map(async (p) => {
        const addr = account(p.key).address as Hex;
        let f = features(obs, strikeUsd, resolveAt - (await this.chainNow()));
        let source = "estimated from the last 40 Chainlink updates";
        if (p.buysData) {
          this.emit("agent", { id: p.id, status: "Buying a 150-update volatility quote from the data desk (x402)" });
          const key = env[p.key];
          const buy = await buyVolatility({ baseUrl: `http://localhost:${process.env.PORT || env.LIVE_PORT || 4022}/desk`, accountId: await hederaAccountOf(addr), privateKeyHex: key.startsWith("0x") ? key : "0x" + key });
          this.emit("tx", { id: p.id, label: `bought a volatility quote for ${Number(buy.paidTinybar) / TINY} HBAR`, hash: buy.settlementTx, url: `https://hashscan.io/testnet/transaction/${buy.settlementTx}`, status: "success" });
          await hcs.postLedger(D.topicId, { v: 1, t: "ledger", kind: "cost", agent: addr, counterparty: buy.payTo, amountTinybar: buy.paidTinybar.toString(), tx: buy.settlementTx, memo: "x402 volatility quote" });
          f = features(obs, strikeUsd, resolveAt - (await this.chainNow()), buy.data.volatility1hAnnualised);
          source = `bought from ${buy.data.seller ?? "the data desk"}`;
        }
        this.emit("agent", { id: p.id, status: "Thinking", features: { pBase: f.pBase, z: f.z, sigmaAnnual: f.sigmaAnnual, trend10: f.trend10, change1hPct: f.change1hPct, source } });
        const out = await decide(this.cfg, SYSTEM, this.brief(p, f, question, source, Math.round((obs[obs.length - 1].t - obs[0].t) / 60)), p.temp, (txt) => this.emit("thought", { id: p.id, text: txt }));
        let reasoning = out.reasoning;
        if (reasoning.length > MAX_REASON) reasoning = reasoning.slice(0, reasoning.lastIndexOf(" ", MAX_REASON)) + "…";
        const probBps = out.probYesPercent * 100;
        this.emit("decision", { id: p.id, probBps, reasoning, model: out.model, ms: out.ms, modelProb: Math.round(f.pBase * 100) });

        const nonce = newNonce();
        const commitment = commitmentOf({ roundId, agent: addr, probBps, reasoning, nonce });
        plays.push({ p, addr, probBps, reasoning, nonce });
        fs.writeFileSync(path.join(ROOT, "deployments", "live-state.json"), JSON.stringify({ roundId: roundId.toString(), plays: plays.map((x) => ({ id: x.p.id, addr: x.addr, probBps: x.probBps, reasoning: x.reasoning, nonce: x.nonce })) }, null, 2));
        this.emit("agent", { id: p.id, status: "Sealing its forecast" });
        await this.send(p.key, D.arena, arenaAbi, "commit", [roundId, commitment], "sealed forecast on-chain", p.id, FEE_TX_VALUE);
        const m = await hcs.post(D.topicId, { v: 1, t: "commit", round: roundId.toString(), agent: addr, commitment });
        this.emit("hcs", { id: p.id, label: "fingerprint on the audit topic", sequence: m.sequence, url: `https://hashscan.io/testnet/topic/${D.topicId}` });
        this.emit("agent", { id: p.id, status: "Sealed. Waiting for the others" });
      }));

      // ---- reveal
      this.emit("phase", { phase: "seal", detail: "Everyone has sealed. Waiting for the commit deadline." });
      await this.waitChain(commitDeadline, "seal");
      this.emit("phase", { phase: "reveal", detail: "Reveal window. Each agent shows its probability and reasoning." });
      await Promise.all(plays.map(async ({ p, addr, probBps, reasoning, nonce }) => {
        await this.send(p.key, D.arena, arenaAbi, "reveal", [roundId, probBps, reasoningHash(reasoning), nonce], "revealed on-chain", p.id);
        const m = await hcs.post(D.topicId, { v: 1, t: "reveal", round: roundId.toString(), agent: addr, probBps, reasoning, nonce });
        this.emit("hcs", { id: p.id, label: "reasoning published on the audit topic", sequence: m.sequence, url: `https://hashscan.io/testnet/topic/${D.topicId}` });
        this.emit("agent", { id: p.id, status: "Revealed" });
      }));

      // ---- the oracle decides
      this.emit("phase", { phase: "oracle", detail: "Waiting for the first Chainlink update at or after the deadline." });
      await this.waitChain(resolveAt, "oracle");
      let feedRound: bigint | null = null;
      const deadline = Date.now() + 60 * 60_000; // measured on this feed: median gap 4.5 min, p90 17.5 min, max 51 min
      while (feedRound === null) {
        if (Date.now() > deadline) throw new Error("Chainlink did not update within 60 minutes");
        const [id, ans, , upd] = await retry("Chainlink feed", () => pub.readContract({ address: FEED, abi: feedAbi, functionName: "latestRoundData" }));
        this.emit("feed", { price: Number(ans) / 1e8, updatedAt: Number(upd), resolveAt, waiting: Number(upd) < resolveAt });
        if (Number(upd) >= resolveAt) {
          let r = id;
          for (;;) {
            const prev = await retry("Chainlink feed", () => pub.readContract({ address: FEED, abi: feedAbi, functionName: "getRoundData", args: [r - 1n] }));
            if (Number(prev[3]) < resolveAt) break;
            r -= 1n;
          }
          feedRound = r;
        } else await sleep(10_000);
      }
      await this.send("DEPLOYER_KEY", D.arena, arenaAbi, "resolve", [roundId, feedRound], "resolved from the Chainlink round", "operator");
      const rd: any = await pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "rounds", args: [roundId] });
      this.emit("resolved", { outcome: rd[8] ? "YES" : "NO", answer: Number(rd[9]) / 1e8, strike: strikeUsd });

      // ---- score and rating
      this.emit("phase", { phase: "score", detail: "Calibration scores are written on-chain, then each rating sets a spending ceiling." });
      for (const { p, addr } of plays) await this.send("DEPLOYER_KEY", D.arena, arenaAbi, "settle", [roundId, addr], `scored ${p.name}`, p.id);
      // public nodes can lag a few seconds behind a receipt: wait until every settle is visible before reading ratings
      for (const { p, addr } of plays) {
        const prevRounds = before.find((b) => b.id === p.id)!.rounds;
        await retry(`${p.name}'s score to become visible`, async () => {
          const a: any = await pub.readContract({ address: D.arena, abi: arenaAbi, functionName: "agents", args: [addr] });
          if (Number(a[3]) <= prevRounds) throw new Error("settle not visible yet");
        }, 12);
      }
      const after = (await this.state()).agents;
      this.emit("ratings", { agents: after.map((a) => ({ ...a, before: before.find((b) => b.id === a.id) })) });

      // ---- the agents use their new authority: try to move 2 HBAR through the gate
      this.emit("phase", { phase: "spend", detail: "Each agent now tries to spend 2 HBAR. The gate decides from its rating alone." });
      const payee = account("DEPLOYER_KEY").address; // the operator receives the finale spend
      for (const p of PERSONAS) {
        const addr = account(p.key).address as Hex;
        const esc = (await pub.readContract({ address: D.gate, abi: gateNativeAbi, functionName: "balanceOf", args: [addr] })) as bigint;
        if (esc < SPEND_TINY) {
          this.emit("agent", { id: p.id, status: "Topping up its escrow" });
          await this.send("DEPLOYER_KEY", D.gate, gateNativeAbi, "deposit", [addr], "escrow top-up", p.id, parseEther("5"));
        }
        const ceiling = Number((await pub.readContract({ address: D.gate, abi: ceilingAbi, functionName: "ceilingOf", args: [addr] })) as bigint) / TINY;
        let ok = true;
        try { await pub.simulateContract({ account: account(p.key), address: D.gate, abi: gateNativeAbi, functionName: "spend", args: [payee, SPEND_TINY] }); } catch { ok = false; }
        const rc = await this.send(p.key, D.gate, gateNativeAbi, "spend", [payee, SPEND_TINY], ok ? "spent 2 HBAR" : "2 HBAR refused (reverted)", p.id, 0n, ok ? undefined : 500_000n);
        this.emit("spend", { id: p.id, amountHbar: 2, ceilingHbar: ceiling, accepted: ok && rc.status === "success" });
      }

      // ---- ENS is the public name and credential for these Hedera agents
      this.emit("phase", { phase: "ens", detail: "Publishing each rating to the agent's ENS name, then checking the name and the Hedera registry agree." });
      for (const p of PERSONAS) {
        try {
          const r = await publishRating(p.ens.split(".")[0]);
          this.emit("ens", { id: p.id, name: p.ens, url: etherscan(r.hash), rating: r.view.rating, ceilingHbar: r.view.ceilingHbar });
          const idr = await verifyIdentity(p.ens);
          this.emit("identity", { id: p.id, ok: idr.ok, checks: idr.checks });
        } catch (e: any) {
          this.emit("ens", { id: p.id, name: p.ens, error: String(e?.shortMessage ?? e?.message ?? e) });
        }
      }

      // ---- anyone can recompute the ratings from public data
      this.emit("phase", { phase: "verify", detail: "Recomputing every rating from the public audit topic and the chain." });
      await sleep(6000);
      const records = await fetchTopic(D.topicId);
      const verdicts = [];
      for (const p of PERSONAS) {
        const rep = await verifyAgent({ client: pub as any, arena: D.arena, agent: account(p.key).address as Hex, records });
        verdicts.push({ id: p.id, ok: rep.ok, recomputed: Number(rep.recomputedRating), onChain: Number(rep.onChainRating) });
      }
      this.emit("verify", { verdicts });
      const done = this.emit("done", { roundId: Number(roundId), outcome: rd[8] ? "YES" : "NO", ratings: after });
      this.last = done;
    } finally {
      hcs.close();
    }
  }
}
