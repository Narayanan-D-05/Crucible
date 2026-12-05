import { useEffect, useRef } from "react";
import Lenis from "lenis";
import { Scene } from "./scene/Scene";
import { Labels } from "./scene/Labels";
import { view } from "./scene/world";
import { initDom } from "./dom";
import { chapters } from "./content/chapters";
import { agents } from "./content/data";

// Scroll length per chapter (in viewport heights). The gate chapter is a small story, so it gets the longest stretch.
const LEN: Record<string, number> = { top: 1.3, registry: 1.7, commit: 1.6, reveal: 1.6, resolve: 1.6, score: 1.7, gate: 3.4, market: 1.7, verify: 1.7, why: 1.6 };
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
      </div>

      <p className="hint" data-hint aria-hidden="true">Scroll</p>

      <main className="scroll" aria-hidden="true">
        {chapters.map((c) => (
          <section key={c.id} id={c.id} data-section style={{ height: `${(LEN[c.id] ?? 1.6) * 100}vh` }} />
        ))}
      </main>
    </>
  );
}
