import { expect } from "chai";
import { partialReasoning, llmConfig, llmReady } from "../server/llm";
import { features, volatilityForecaster, type Obs } from "../src/forecast";
import * as fs from "node:fs";
import * as ts from "typescript";

// web/ is an ES-module package, so load the real reducer by transpiling its source (this tests the shipped file, not a copy)
type ModelApi = typeof import("../web/src/live/model");
const loadModel = (): ModelApi => {
  const src = fs.readFileSync("web/src/live/model.ts", "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m: { exports: any } = { exports: {} };
  new Function("exports", "module", out)(m.exports, m);
  return m.exports as ModelApi;
};
const { apply, initial, phaseIndex } = loadModel();
type Ev = import("../web/src/live/model").Ev;

describe("live: model output parsing", () => {
  it("extracts the reasoning written so far from an unfinished JSON stream", () => {
    expect(partialReasoning('{"reas')).to.equal("");
    expect(partialReasoning('{"reasoning":"The strike is 0.8 sd')).to.equal("The strike is 0.8 sd");
    expect(partialReasoning('{"reasoning":"He said \\"hold\\" twice","probYesPercent":71}')).to.equal('He said "hold" twice');
    expect(partialReasoning('{"reasoning":"line one\\nline two')).to.equal("line one line two");
  });
  it("uses NVIDIA NIM with the Nemotron Ultra model by default, and lets NIM_MODEL override it", () => {
    const c = llmConfig({ NIM_API_KEY: "k" });
    expect(c.provider).to.equal("nim");
    expect(c.model).to.equal("nvidia/nemotron-3-ultra-550b-a55b");
    expect(c.url).to.equal("https://integrate.api.nvidia.com/v1");
    expect(llmConfig({ NIM_MODEL: "nvidia/nemotron-3.5-lightning-30b-a3b" }).model).to.equal("nvidia/nemotron-3.5-lightning-30b-a3b");
  });
  it("refuses to run without a key instead of substituting an answer", async () => {
    const r = await llmReady(llmConfig({}));
    expect(r.ok).to.equal(false);
    expect(r.detail).to.contain("NIM_API_KEY");
  });
});

describe("live: quant features the agents reason on", () => {
  const obs: Obs[] = Array.from({ length: 40 }, (_, i) => ({ t: 1_000_000 + i * 300, price: 0.05 * (1 + 0.004 * Math.sin(i / 3)) }));
  it("agrees with the lognormal forecaster on the same inputs", () => {
    const strike = obs[obs.length - 1].price * 0.9997; // near the money, so neither side hits the forecaster's 3-97% clamp
    const f = features(obs, strike, 600);
    const fc = volatilityForecaster(obs, strike, 600);
    expect(Math.abs(Math.round(f.pBase * 10000) - fc.probBps)).to.be.lessThan(2);
  });
  it("probability falls as the strike rises, and z has the right sign", () => {
    const spot = obs[obs.length - 1].price;
    const lo = features(obs, spot * 0.9995, 600), hi = features(obs, spot * 1.0005, 600);
    expect(lo.pBase).to.be.greaterThan(hi.pBase);
    expect(lo.z).to.be.lessThan(0);
    expect(hi.z).to.be.greaterThan(0);
  });
  it("a purchased volatility replaces the estimated one", () => {
    const own = features(obs, 0.0498, 600);
    const bought = features(obs, 0.0498, 600, 1.7);
    expect(bought.sigmaAnnual).to.be.closeTo(1.7, 1e-9);
    expect(bought.sigmaAnnual).to.not.equal(own.sigmaAnnual);
  });
  it("reports distance from spot and the recent trend", () => {
    const f = features(obs, obs[obs.length - 1].price * 1.01, 600);
    expect(f.distPct).to.be.closeTo(1, 1e-9);
    expect(f.change1hPct).to.be.a("number");
  });
});

describe("live: event stream becomes UI state", () => {
  const at = 1;
  const stream: Ev[] = [
    { t: "phase", at, phase: "setup", detail: "go" },
    { t: "agents", at, agents: [{ id: "A", name: "Quant", ens: "a.eth", address: "0x1", rating: 100, mandateHbar: 1 }, { id: "B", name: "Trend", ens: "b.eth", address: "0x2", rating: 0, mandateHbar: 1 }, { id: "C", name: "Skeptic", ens: "c.eth", address: "0x3", rating: 0, mandateHbar: 1 }] },
    { t: "round", at, roundId: 3, question: "q?", spot: 0.05, strike: 0.0499, factor: 1, commitDeadline: 1, revealDeadline: 2, resolveAt: 2 },
    { t: "thought", at, id: "A", text: "so far" },
    { t: "decision", at, id: "A", probBps: 7900, reasoning: "final", model: "m", ms: 1000, modelProb: 79 },
    { t: "tx", at, id: "A", label: "sealed", hash: "0xh", url: "u", status: "success" },
    { t: "resolved", at, outcome: "YES", answer: 0.0502, strike: 0.0499 },
    { t: "ratings", at, agents: [{ id: "A", rating: 2100, mandateHbar: 5 }, { id: "B", rating: 0, mandateHbar: 1 }, { id: "C", rating: -200, mandateHbar: 1 }] },
    { t: "spend", at, id: "A", amountHbar: 2, ceilingHbar: 5, accepted: true },
    { t: "verify", at, verdicts: [{ id: "A", ok: true, recomputed: 2100, onChain: 2100 }] },
    { t: "done", at },
  ];
  const replay = () => stream.reduce(apply, initial());
  it("reduces a full run to the expected final state", () => {
    const s = replay();
    expect(s.done).to.equal(true);
    expect(s.round?.roundId).to.equal(3);
    expect(s.resolved?.outcome).to.equal("YES");
    expect(s.agents.A.decision?.probBps).to.equal(7900);
    expect(s.agents.A.thought).to.equal("final"); // the final reasoning replaces the streamed fragment
    expect(s.agents.A.before?.rating).to.equal(100);
    expect(s.agents.A.after).to.deep.equal({ rating: 2100, mandateHbar: 5 });
    expect(s.agents.A.spend?.accepted).to.equal(true);
    expect(s.agents.A.verify?.ok).to.equal(true);
    expect(s.agents.A.txs).to.have.length(1);
  });
  it("is deterministic and does not mutate earlier states", () => {
    const early = stream.slice(0, 3).reduce(apply, initial());
    const snapshot = JSON.stringify(early);
    stream.slice(3).reduce(apply, early);
    expect(JSON.stringify(early)).to.equal(snapshot);
    expect(JSON.stringify(replay())).to.equal(JSON.stringify(replay()));
  });
  it("keeps agents independent and maps phases to steps", () => {
    const s = replay();
    expect(s.agents.B.decision).to.equal(undefined);
    expect(phaseIndex("round")).to.equal(phaseIndex("setup"));
    expect(phaseIndex("oracle")).to.be.greaterThan(phaseIndex("reveal"));
    expect(phaseIndex("nope")).to.equal(-1);
  });
  it("starting a new round leaves nothing of the previous round behind", () => {
    const finished = replay();
    expect(finished.done).to.equal(true);
    expect(finished.resolved?.outcome).to.equal("YES");
    // the first event of the next run
    const next = apply(finished, { t: "phase", at, phase: "setup", detail: "go again" });
    expect(next.done).to.equal(false);
    expect(next.resolved).to.equal(undefined);
    expect(next.round).to.equal(undefined);
    expect(next.feed).to.equal(undefined);
    for (const id of ["A", "B", "C"] as const) {
      expect(next.agents[id].decision, id).to.equal(undefined);
      expect(next.agents[id].after, id).to.equal(undefined);
      expect(next.agents[id].spend, id).to.equal(undefined);
      expect(next.agents[id].verify, id).to.equal(undefined);
      expect(next.agents[id].thought, id).to.equal("");
      expect(next.agents[id].txs, id).to.have.length(0);
    }
    // and the next run's events then build up normally
    const again = apply(next, { t: "decision", at, id: "B", probBps: 6100, reasoning: "new", model: "m", ms: 1, modelProb: 60 });
    expect(again.agents.B.decision?.probBps).to.equal(6100);
    expect(again.agents.A.decision).to.equal(undefined);
  });
});
