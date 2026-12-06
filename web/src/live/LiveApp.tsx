import { useEffect, useReducer, useRef, useState } from "react";
import { Scene } from "../scene/Scene";
import { Labels, labelEls } from "../scene/Labels";
import { view, ratingsRt, boardRt } from "../scene/world";
import { initDom } from "../dom";
import { agents as palette } from "../content/data";
import { apply, initial, PHASES, phaseIndex, STAGE_F, type Ev, type LiveState, type AgentUI } from "./model";

const API = (import.meta.env.VITE_LIVE_URL as string | undefined) ?? "";
type Info = { running: boolean; llm: { ok: boolean; detail: string; model: string; provider: string }; agents: { id: "A" | "B" | "C"; name: string; ens: string; rating: number; mandateHbar: number }[]; last: Ev | null };

const reducer = (s: LiveState, e: Ev): LiveState => (e.t === "__reset" ? initial() : apply(s, e));
const color = (id: string) => palette.find((a) => a.id === id)!.color;
const mmss = (n: number) => `${Math.floor(n / 60)}:${String(Math.max(0, Math.round(n % 60))).padStart(2, "0")}`;
const sign = (n: number) => (n > 0 ? `+${n.toLocaleString("en-US")}` : n.toLocaleString("en-US"));

function tagFor(a: AgentUI, phase: string): string {
  if (["score", "spend", "ens", "verify"].includes(phase)) return ""; // the cards carry the results; tags would only cover the agents
  if (a.decision && phase === "reveal") return a.txs.some((t) => t.label.startsWith("revealed")) ? "revealed" : "revealing";
  if (a.decision) return a.txs.some((t) => t.label.startsWith("sealed")) ? `sealed ${a.decision.probBps / 100}%` : "sealing";
  if (a.status.startsWith("Thinking")) return "thinking";
  if (a.status.startsWith("Buying")) return "buying data";
  return "";
}

export default function LiveApp() {
  const [s, dispatch] = useReducer(reducer, undefined, initial);
  const [info, setInfo] = useState<Info | null>(null);
  const [offline, setOffline] = useState(false);
  const [starting, setStarting] = useState(false);
  const [msg, setMsg] = useState("");
  const [now, setNow] = useState(Date.now());
  const sRef = useRef(s);
  sRef.current = s;

  // stage setup: the live page owns the camera position instead of the scroll
  useEffect(() => {
    initDom();
    document.documentElement.dataset.liveMode = "1";
    view.lock = true;
    view.forceSide = 0.5;
    view.yShift = 0.16;
    view.zoomMul = 0.78;
    view.f = 1.3;
    let raf = 0, last = performance.now();
    let pinned: number | null = null;
    if (new URLSearchParams(window.location.search).has("debug")) (window as unknown as { __liveF: (f: number) => void }).__liveF = (f) => { pinned = f; view.f = f; view.snap = true; };
    const loop = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000); last = t;
      if (pinned === null) {
        const target = STAGE_F[sRef.current.phase] ?? 1.3;
        view.f += (target - view.f) * (1 - Math.exp(-dt * 1.3));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const clock = setInterval(() => setNow(Date.now()), 500);
    return () => { cancelAnimationFrame(raf); clearInterval(clock); view.lock = false; view.forceSide = null; view.yShift = 0; view.zoomMul = 1; delete document.documentElement.dataset.liveMode; };
  }, []);

  // live event stream. The server replays the whole run on connect, so reset first.
  useEffect(() => {
    const es = new EventSource(`${API}/api/live/events`);
    es.onopen = () => { setOffline(false); dispatch({ t: "__reset", at: 0 }); };
    es.onmessage = (m) => dispatch(JSON.parse(m.data));
    es.onerror = () => setOffline(true);
    return () => es.close();
  }, []);

  const refresh = async () => {
    try { setInfo(await (await fetch(`${API}/api/live/state`)).json()); setOffline(false); } catch { setOffline(true); }
  };
  useEffect(() => { refresh(); const i = setInterval(refresh, 15000); return () => clearInterval(i); }, []);
  useEffect(() => { if (s.done) refresh(); }, [s.done]);

  // the rating columns and the tags above each agent follow the real data
  useEffect(() => {
    (["A", "B", "C"] as const).forEach((id) => {
      const a = s.agents[id];
      const r = a.after?.rating ?? a.before?.rating ?? info?.agents.find((x) => x.id === id)?.rating;
      if (r !== undefined) { ratingsRt[id] = r; const el = labelEls.get(`s-${id}`); if (el) el.textContent = r.toLocaleString("en-US"); }
      const tag = labelEls.get(`tag-${id}`);
      if (tag) tag.textContent = tagFor(a, s.phase);
    });
  }, [s, info]);

  // the reveal board shows what the agents actually forecast, once they have
  useEffect(() => {
    const ds = (["A", "B", "C"] as const).map((id) => ({ id, d: s.agents[id].decision, name: s.agents[id].name }));
    // a new round clears the board too: show "waiting" until this round's forecasts exist
    boardRt.reveal = ["Forecasts", ...ds.map((x) => `${x.name.padEnd(8)} ${x.d ? `${x.d.probBps / 100}% YES` : "waiting"}`)];
    boardRt.version += 1;
  }, [s.agents.A.decision, s.agents.B.decision, s.agents.C.decision]);

  const start = async () => {
    setStarting(true); setMsg("");
    try {
      const r = await fetch(`${API}/api/live/start`, { method: "POST" });
      if (!r.ok) setMsg((await r.json()).error ?? "Could not start a round.");
    } catch { setMsg("The live server is not reachable."); }
    setStarting(false);
  };

  const running = s.started && !s.done && !s.error;
  const idx = phaseIndex(s.phase);
  const remaining = s.tick ? Math.max(0, s.tick.remaining - (now - s.tick.at) / 1000) : 0;
  const tickLabel = s.tick?.phase === "seal" ? "Seal closes in" : s.tick?.phase === "oracle" ? "Waiting for Chainlink" : "";
  const canStart = !!info?.llm.ok && !info?.running && !running && !offline;

  return (
    <>
      <div id="sky" aria-hidden="true" />
      <div id="stage"><Scene /></div>
      <Labels />

      <header className="bar">
        <a className="mark" href="/" aria-label="Crucible home">
          <span className="mark-dots" aria-hidden="true">{palette.map((a) => <i key={a.id} style={{ background: a.color }} />)}</span>
          Crucible
        </a>
        <div className="live-actions">
          <span className={`chip ${offline ? "bad" : running ? "run" : ""}`} role="status">
            {offline ? "Server offline" : running ? "Round in progress" : s.done ? "Round complete" : "Ready"}
          </span>
          <button className="cta" onClick={start} disabled={!canStart || starting}>{s.done ? "Run another round" : "Run a live round"}</button>
        </div>
      </header>

      <section className="hud-top" aria-live="polite">
        {!s.started && !offline && (
          <div className="card-lite">
            <h1>Three agents. One real round.</h1>
            <p>Each agent reads a live Chainlink price on Hedera testnet, reasons about it with a language model, and seals a forecast before the outcome exists. When the oracle resolves, their ratings change on Hedera, the ratings set what each agent may spend, and each rating is published to the agent's ENS name.</p>
            <p className="meta">{info ? (info.llm.ok ? `Model: ${info.llm.model} on ${info.llm.provider === "nim" ? "NVIDIA NIM" : info.llm.provider}. A round takes roughly 10 to 25 minutes, mostly waiting for the next Chainlink update (its median gap is 4.5 minutes, sometimes much longer).` : `Model not ready: ${info.llm.detail}`) : "Connecting to the live server…"}</p>
            {msg && <p className="err">{msg}</p>}
          </div>
        )}
        {offline && (
          <div className="card-lite warn"><h1>The live server is offline.</h1><p>Start it with <code>npm run live</code> in the project folder, then reload.</p></div>
        )}
        {s.round && (
          <div className="card-lite q">
            <p className="question" title={s.round.question}>{s.round.question}</p>
            <dl>
              <div><dt>Spot</dt><dd>${s.round.spot.toFixed(5)}</dd></div>
              <div><dt>Strike</dt><dd>${s.round.strike.toFixed(4)}</dd></div>
              {s.feed && <div><dt>Feed now</dt><dd>${s.feed.price.toFixed(5)}</dd></div>}
              {tickLabel && remaining > 0 && <div><dt>{tickLabel}</dt><dd>{mmss(remaining)}</dd></div>}
              {s.resolved && <div className={`out ${s.resolved.outcome}`}><dt>Outcome</dt><dd>{s.resolved.outcome} at ${s.resolved.answer.toFixed(5)}</dd></div>}
            </dl>
            {(!s.done || s.error) && <p className="meta">{s.error ? `Stopped: ${s.error}` : s.detail}</p>}
          </div>
        )}
      </section>

      <ol className="stepper" aria-label="Round progress">
        {PHASES.map((p, i) => (
          <li key={p.key} className={i < idx || s.done ? "done" : i === idx ? "now" : ""} aria-current={i === idx ? "step" : undefined}>
            <span />{p.label}
          </li>
        ))}
      </ol>

      <aside className="agent-col" aria-label="The three agents">
        {(["A", "B", "C"] as const).map((id) => <AgentCard key={id} a={s.agents[id]} info={info} done={s.done} />)}
      </aside>
    </>
  );
}

function AgentCard({ a, info }: { a: AgentUI; info: Info | null; done: boolean }) {
  const [open, setOpen] = useState(false);
  const base = info?.agents.find((x) => x.id === a.id);
  const rating = a.after?.rating ?? a.before?.rating ?? base?.rating;
  const prev = a.before?.rating ?? base?.rating;
  const ceiling = a.after?.mandateHbar ?? a.before?.mandateHbar ?? base?.mandateHbar;
  const name = a.name || base?.name || a.id;
  const ensName = a.ens || base?.ens || "";

  // the outcome of each step as one small badge each, instead of a sentence each
  const badges: { text: string; ok: boolean; href?: string; tip?: string }[] = [];
  if (a.spend) badges.push({ text: `2 HBAR ${a.spend.accepted ? "cleared" : "refused"}`, ok: a.spend.accepted, tip: `Tried 2 HBAR against a ${a.spend.ceilingHbar} HBAR ceiling` });
  if (a.published) badges.push({ text: a.published.error ? "ENS failed" : "ENS updated", ok: !a.published.error, href: a.published.url, tip: a.published.error });
  if (a.identity) badges.push({ text: `Identity ${a.identity.checks.filter((c) => c.ok).length}/${a.identity.checks.length}`, ok: a.identity.ok, tip: a.identity.checks.map((c) => `${c.ok ? "ok" : "FAIL"}: ${c.name}`).join("; ") });
  if (a.verify) badges.push({ text: a.verify.ok ? "Verified" : "Mismatch", ok: a.verify.ok, tip: `Recomputed ${a.verify.recomputed} vs on-chain ${a.verify.onChain}` });

  return (
    <article className="agent" style={{ ["--c" as string]: color(a.id) }}>
      <header>
        <span className="swatch" />
        <div className="who"><h2>{name}</h2><p className="ens">{ensName}</p></div>
        <span className="state">{a.status}</span>
      </header>

      {(a.thought || a.features) && (
        <p className={`why ${open ? "open" : ""}`} onClick={() => setOpen(!open)} title="Click to read it all">{a.thought || "Reading the market…"}</p>
      )}

      {a.decision && (
        <div className="prob" title={a.features ? `Tool said ${Math.round(a.features.pBase * 100)}%, volatility ${a.features.sigmaAnnual.toFixed(2)} (${a.features.source})` : undefined}>
          <div className="track"><i className="model" style={{ left: `${a.decision.modelProb}%` }} /><i className="fill" style={{ width: `${a.decision.probBps / 100}%` }} /></div>
          <p><b>{a.decision.probBps / 100}%</b> YES <span>tool {a.decision.modelProb}%</span></p>
        </div>
      )}

      {rating !== undefined && (
        <p className="rating">
          <b>{rating.toLocaleString("en-US")}</b>
          {a.after && prev !== undefined && <em className={a.after.rating - prev >= 0 ? "up" : "down"}>{sign(a.after.rating - prev)}</em>}
          <span>rating</span>
          <b>{ceiling ?? 0} HBAR</b>
          {a.after && a.before && a.after.mandateHbar !== a.before.mandateHbar && <em className={a.after.mandateHbar > a.before.mandateHbar ? "up" : "down"}>was {a.before.mandateHbar}</em>}
          <span>ceiling</span>
        </p>
      )}

      {badges.length > 0 && (
        <ul className="badges">
          {badges.map((b, i) => (
            <li key={i} className={b.ok ? "ok" : "no"} title={b.tip}>{b.href ? <a href={b.href} target="_blank" rel="noreferrer">{b.text}</a> : b.text}</li>
          ))}
        </ul>
      )}

      {a.txs.length > 0 && (
        <details className="txs">
          <summary>{a.txs.length} transactions</summary>
          <ul>{a.txs.map((t, i) => <li key={i}><a href={t.url} target="_blank" rel="noreferrer">{t.label}</a></li>)}</ul>
        </details>
      )}
    </article>
  );
}
