/** Turns the server's event stream into UI state. Pure and deterministic: replaying the same events gives the same state. */
export interface Ev { t: string; at: number; [k: string]: any }
export type AgentId = "A" | "B" | "C";

export interface AgentUI {
  id: AgentId; name: string; ens: string; address: string;
  status: string; thought: string;
  features?: { pBase: number; z: number; sigmaAnnual: number; trend10: number; change1hPct: number; source: string };
  decision?: { probBps: number; reasoning: string; model: string; ms: number; modelProb: number };
  txs: { label: string; url: string; status: string }[];
  hcs: number;
  before?: { rating: number; mandateHbar: number };
  after?: { rating: number; mandateHbar: number };
  spend?: { accepted: boolean; ceilingHbar: number; amountHbar: number };
  verify?: { ok: boolean; recomputed: number; onChain: number };
  published?: { url?: string; error?: string };
  identity?: { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] };
}

export interface LiveState {
  phase: string; detail: string;
  round?: { roundId: number; question: string; spot: number; strike: number; factor: number; commitDeadline: number; revealDeadline: number; resolveAt: number };
  agents: Record<AgentId, AgentUI>;
  feed?: { price: number; updatedAt: number; waiting: boolean };
  resolved?: { outcome: "YES" | "NO"; answer: number; strike: number };
  tick?: { phase: string; remaining: number; at: number };
  done: boolean; error?: string; started: boolean;
}

const blank = (id: AgentId, name: string): AgentUI => ({ id, name, ens: "", address: "", status: "Waiting", thought: "", txs: [], hcs: 0 });
export const initial = (): LiveState => ({
  phase: "idle", detail: "", done: false, started: false,
  agents: { A: blank("A", "Quant"), B: blank("B", "Trend"), C: blank("C", "Skeptic") },
});

export const PHASES = [
  { key: "setup", label: "Register" },
  { key: "think", label: "Think" },
  { key: "seal", label: "Seal" },
  { key: "reveal", label: "Reveal" },
  { key: "oracle", label: "Oracle" },
  { key: "score", label: "Score" },
  { key: "spend", label: "Spend" },
  { key: "ens", label: "ENS" },
  { key: "verify", label: "Verify" },
] as const;
export const phaseIndex = (p: string) => { const k = p === "round" ? "setup" : p; return PHASES.findIndex((x) => x.key === k); };

export function apply(before: LiveState, e: Ev): LiveState {
  // "setup" is always the first event of a run, so it starts from a clean slate: nothing from the previous round may survive
  const prev = e.t === "phase" && e.phase === "setup" ? initial() : before;
  const s: LiveState = { ...prev, agents: { A: { ...prev.agents.A }, B: { ...prev.agents.B }, C: { ...prev.agents.C } } };
  const ag = (id: string) => s.agents[id as AgentId];
  switch (e.t) {
    case "phase": s.phase = e.phase; s.detail = e.detail; s.started = true; break;
    case "agents": for (const a of e.agents) Object.assign(ag(a.id), { name: a.name, ens: a.ens, address: a.address, before: { rating: a.rating, mandateHbar: a.mandateHbar } }); break;
    case "round": s.round = e as unknown as NonNullable<LiveState["round"]>; break;
    case "tick": s.tick = { phase: e.phase, remaining: e.remaining, at: e.at }; break;
    case "agent": { const a = ag(e.id); a.status = e.status; if (e.features) a.features = e.features; break; }
    case "thought": ag(e.id).thought = e.text; break;
    case "decision": { const a = ag(e.id); a.decision = { probBps: e.probBps, reasoning: e.reasoning, model: e.model, ms: e.ms, modelProb: e.modelProb }; a.thought = e.reasoning; break; }
    case "tx": if (ag(e.id)) ag(e.id).txs = [...ag(e.id).txs, { label: e.label, url: e.url, status: e.status }]; break;
    case "hcs": ag(e.id).hcs += 1; break;
    case "feed": s.feed = { price: e.price, updatedAt: e.updatedAt, waiting: e.waiting }; break;
    case "resolved": s.resolved = { outcome: e.outcome, answer: e.answer, strike: e.strike }; break;
    case "ratings": for (const a of e.agents) ag(a.id).after = { rating: a.rating, mandateHbar: a.mandateHbar }; break;
    case "spend": ag(e.id).spend = { accepted: e.accepted, ceilingHbar: e.ceilingHbar, amountHbar: e.amountHbar }; break;
    case "ens": ag(e.id).published = { url: e.url, error: e.error }; break;
    case "identity": ag(e.id).identity = { ok: e.ok, checks: e.checks }; break;
    case "verify": for (const v of e.verdicts) ag(v.id).verify = { ok: v.ok, recomputed: v.recomputed, onChain: v.onChain }; break;
    case "done": s.done = true; for (const id of ["A", "B", "C"]) ag(id).status = "Round complete"; break;
    case "error": s.error = e.message; break;
  }
  return s;
}

/** which scroll-story chapter the 3D stage shows for each phase */
export const STAGE_F: Record<string, number> = { idle: 1.3, setup: 1.3, round: 1.3, think: 2.3, seal: 2.3, reveal: 3.3, oracle: 4.3, score: 5.3, spend: 5.3, ens: 5.3, verify: 5.3 };
