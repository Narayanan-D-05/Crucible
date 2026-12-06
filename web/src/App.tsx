import { useEffect, useRef } from "react";
import Lenis from "lenis";
import { Scene } from "./scene/Scene";
import { Labels } from "./scene/Labels";
import { view } from "./scene/world";
import { initDom } from "./dom";
import { chapters } from "./content/chapters";
import { agents } from "./content/data";

// Scroll length per chapter (in viewport heights). The gate chapter is a small story, so it gets the longest stretch.
const LEN: Record<string, number> = { top: 3.8, registry: 1.7, commit: 1.6, reveal: 1.6, resolve: 1.6, score: 1.7, gate: 3.4, market: 1.7, verify: 1.7, why: 1.6 };
const STEPS = chapters.filter((c) => c.step).length;

export default function App() {
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    initDom();
    history.scrollRestoration = "manual";
    // ?debug: lets a test harness pin the story position and skip easing (used for visual checks)
    if (new URLSearchParams(window.location.search).has("debug")) {
      (window as unknown as { __setF: (f: number) => void }).__setF = (f: number) => { view.lock = true; view.snap = true; view.f = f; };
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lenis = new Lenis({ lerp: reduce ? 1 : 0.085, smoothWheel: !reduce });
    lenisRef.current = lenis;
    let tops: number[] = [], hs: number[] = [];
    const measure = () => {
      const secs = [...document.querySelectorAll<HTMLElement>("[data-section]")];
      tops = secs.map((s) => s.offsetTop);
      hs = secs.map((s) => s.offsetHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    let raf = 0;
    const loop = (time: number) => {
      lenis.raf(time);
      const y = lenis.scroll;
      let k = tops.length - 1;
      for (let i = 0; i < tops.length; i++) if (y < (tops[i + 1] ?? Infinity)) { k = i; break; }
      if (!view.lock) view.f = k + (y - tops[k]) / hs[k];
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    window.scrollTo(0, 0);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); lenis.destroy(); };
  }, []);

  const go = (id: string) => {
    const el = document.getElementById(id);
    if (el && lenisRef.current) lenisRef.current.scrollTo(el.offsetTop + 2, { duration: 1.6 });
  };

  return (
    <>
      <div id="sky" aria-hidden="true" />
      <div id="stage">
        <Scene />
      </div>
      <Labels />

      <header className="bar">
        <a className="mark" href="#top" onClick={(e) => { e.preventDefault(); go("top"); }} aria-label="Crucible, back to top">
          <span className="mark-dots" aria-hidden="true">{agents.map((a) => <i key={a.id} style={{ background: a.color }} />)}</span>
          Crucible
        </a>
        <a className="bar-link" href="/live.html">Watch a live round</a>
      </header>

      <nav className="rail" aria-label="Chapters">
        {chapters.map((c) => (
          <button key={c.id} data-dot className="dot-btn" onClick={() => go(c.id)} aria-label={`${c.pill}: ${c.title}`} title={c.pill}>
            <span />
          </button>
        ))}
      </nav>

      <div className="cards">
        {chapters.map((c, i) => (
          <article key={c.id} data-card className={`card ${c.side} ${i === 0 ? "hero" : ""}`} aria-labelledby={`t-${c.id}`}>
            {c.step && <p className="step">Step {c.step} of {STEPS}</p>}
            {i === 0 ? <h1 id={`t-${c.id}`}>{c.title}</h1> : <h2 id={`t-${c.id}`}>{c.title}</h2>}
            {c.body.map((p, j) => <p key={j}>{p}</p>)}
            {c.bullets && <ul>{c.bullets.map((b) => <li key={b}>{b}</li>)}</ul>}
            {c.cta && <a className="cta" href={c.cta.href}>{c.cta.label}</a>}
            {c.links && (
              <ul className="links">
                {c.links.map((l) => (
                  <li key={l.href}><a href={l.href} target="_blank" rel="noreferrer">{l.label}</a></li>
                ))}
              </ul>
            )}
          </article>
        ))}
        <article className="card left problem" data-beat="0.28,0.47" aria-labelledby="t-problem">
        <h2 id="t-problem">Agents hold keys. Nothing proves they deserve them.</h2>
        <p className="big"><b data-count="972">$0</b> million lost to hacks in the first half of 2026</p>
        <p className="big"><b data-count="207">0</b> incidents, the most ever recorded</p>
        <p>The worst damage came from compromised keys and over-broad privileged access: authority held by something that never had to earn it.</p>
        <p>Autonomous agents hold keys too.</p>
        <a className="src" href="https://www.theblock.co/news/ecosystems/2026-07-09-crypto-hack-losses-fall-below-1-billion-in-h1-2026-even-as-attack-volume-hits-record-immunefi-407707" target="_blank" rel="noreferrer">Source: Immunefi, June 2026 Ecosystem Update, via The Block</a>
      </article>

      <article className="card left solution" data-beat="0.5,0.82" aria-labelledby="t-solution">
        <h2 id="t-solution">So we make agents earn it.</h2>
        <p>Every agent forecasts a real price, seals its reasoning before the outcome, and is scored by a Chainlink feed. The score becomes an on-chain rating, and the rating alone sets what it may spend.</p>
        <p>Scroll to follow one agent through a full round.</p>
      </article>
      </div>

      <aside className="sponsors" aria-label="Built with">
        <span>Built with</span>
        <a href="https://hedera.com" target="_blank" rel="noreferrer" title="Hedera"><img src="/sponsors/hedera.svg" alt="Hedera" /></a>
        <a href="https://ens.domains" target="_blank" rel="noreferrer" title="ENS"><img src="/sponsors/ens.svg" alt="ENS" /></a>
        <a href="https://chain.link" target="_blank" rel="noreferrer" title="Chainlink"><img src="/sponsors/chainlink.svg" alt="Chainlink" /></a>
        <a href="https://www.x402.org" target="_blank" rel="noreferrer" title="x402" className="word">x402</a>
      </aside>

      <p className="hint" data-hint aria-hidden="true">Scroll</p>

      <main className="scroll" aria-hidden="true">
        {chapters.map((c) => (
          <section key={c.id} id={c.id} data-section style={{ height: `${(LEN[c.id] ?? 1.6) * 100}vh` }} />
        ))}
      </main>
    </>
  );
}
