import { HOLD } from "./scene/world";

let root: HTMLElement;
let cards: HTMLElement[] = [];
let stations: HTMLElement[] = [];
let dots: HTMLElement[] = [];
let hint: HTMLElement | null = null;
let beats: HTMLElement[] = [];
let activeStation = -1;

export function initDom() {
  root = document.documentElement;
  cards = [...document.querySelectorAll<HTMLElement>("[data-card]")];
  dots = [...document.querySelectorAll<HTMLElement>("[data-dot]")];
  hint = document.querySelector<HTMLElement>("[data-hint]");
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const css = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;

/** Called every frame from the 3D rig. Cheap: a few style writes, no layout reads. */
export function updateDom(k: number, t: number, _sub: number, f: number, top: number[], bot: number[]) {
  if (!root) return;
  root.style.setProperty("--sky-top", css(top));
  root.style.setProperty("--sky-bot", css(bot));
  const last = cards.length - 1;
  cards.forEach((el, i) => {
    const x = f - i;
    let o = 0;
    if (x >= -0.02 && x <= 1.02) {
      const fadeIn = i === 0 ? 1 : clamp((x + 0.02) / 0.14);
      // the opening card gives way early so the market problem can take the stage
      const fadeOut = i === last ? 1 : i === 0 ? clamp((0.25 - x) / 0.05) : clamp((HOLD + 0.02 - x) / 0.1);
      o = Math.min(fadeIn, fadeOut);
    }
    el.style.opacity = o.toFixed(3);
    el.style.visibility = o > 0.01 ? "visible" : "hidden";
    el.style.pointerEvents = o > 0.6 ? "auto" : "none";
  });
  // beats inside the opening chapter: the market problem, then our answer; numbers climb with the scroll
  if (beats.length === 0) beats = [...document.querySelectorAll<HTMLElement>("[data-beat]")];
  beats.forEach((el) => {
    const [from, to] = (el.dataset.beat || "0,0").split(",").map(Number);
    const o = Math.min(clamp((f - from) / 0.05), clamp((to - f) / 0.05));
    el.style.opacity = o.toFixed(3);
    el.style.visibility = o > 0.01 ? "visible" : "hidden";
    el.style.pointerEvents = o > 0.6 ? "auto" : "none";
    const p = clamp((f - from - 0.02) / 0.14);
    el.querySelectorAll<HTMLElement>("[data-count]").forEach((c) => {
      const v = Math.round(Number(c.dataset.count) * (1 - (1 - p) ** 3));
      c.textContent = c.dataset.count === "972" ? `$${v}` : String(v);
    });
  });
  const current = t > 0.5 ? k + 1 : k;
  if (stations.length === 0) stations = [...document.querySelectorAll<HTMLElement>(".pill.station")];
  if (stations.length === 0) return; // 3D labels not mounted yet
  if (current !== activeStation) {
    activeStation = current;
    stations.forEach((el) => el.classList.toggle("on", Number(el.dataset.i) === current));
    document.querySelectorAll<HTMLElement>("[data-ch]").forEach((el) => el.classList.toggle("show", Number(el.dataset.ch) === current));
    // the full map of stations only shows in the two overview chapters; in close-ups just the active one
    root.dataset.map = current === 0 || current === cards.length - 1 ? "1" : "0";
    dots.forEach((el, i) => (i === current ? el.setAttribute("aria-current", "step") : el.removeAttribute("aria-current")));
  }
  if (hint) hint.style.opacity = f < 0.08 ? "1" : "0";
}
