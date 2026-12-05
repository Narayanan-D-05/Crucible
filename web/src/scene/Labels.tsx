import { useEffect, useRef } from "react";
import * as THREE from "three";
import { SX, rt, pillar, view, locate, lerp } from "./world";
import { hederaRatings } from "../content/data";

type V3 = [number, number, number];
type Kind = "pill" | "sm" | "station" | "screen" | "verdict";
interface Label { id: string; kind: Kind; ch?: number; i?: number; pos: () => V3; text?: string; lines?: string[] }

const ease = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
/** how far the rating columns have grown: they rise while the camera travels to the score station */
export const scaleGrowth = () => { const { k, t } = locate(view.f); return k >= 5 ? 1 : k === 4 ? ease(t) : 0; };

const fixed = (x: number, y: number, z: number) => (): V3 => [x, y, z];
const kioskX = SX.market - 2.5, stallX = SX.market + 3.3, hx = SX.verify + 3.6;
const fmt = (n: number) => (n === 0 ? "0" : `+${n.toLocaleString("en-US")}`);

export const LABELS: Label[] = [
  // map labels: always visible, the active one is highlighted
  ...([["Registry", SX.registry, 1], ["Seal", SX.commit, 2], ["Reveal", SX.reveal, 3], ["Oracle", SX.resolve, 4], ["Scale", SX.score, 5], ["Gate", SX.gate, 6], ["Market", SX.market, 7], ["Ledger", SX.verify, 8]] as [string, number, number][])
    .map(([text, x, i]): Label => ({ id: `st-${i}`, kind: "station", i, text, pos: fixed(x, 0.25, 7.1) })),

  { id: "r1", kind: "sm", ch: 1, text: "agenta.crucibleagents.eth", pos: fixed(SX.registry, 2.9, -3.8) },
  { id: "r2", kind: "sm", ch: 1, text: "ERC-8004 identity #11817", pos: fixed(SX.registry + 1.5, 2.2, -3.0) },

  { id: "c1", kind: "sm", ch: 2, text: "sha256 fingerprint", pos: fixed(SX.commit, 2.3, -3.4) },
  { id: "c2", kind: "sm", ch: 2, text: "Hedera topic stamps the time", pos: fixed(SX.commit + 3.4, 6.9, -4.6) },

  { id: "v1", kind: "screen", ch: 3, lines: ["P(YES) 50.8%", "reveal matches the sealed fingerprint", "reasoning hash equal"], pos: fixed(SX.reveal, 3.7, -4.8) },

  { id: "o1", kind: "sm", ch: 4, text: "first round at or after the deadline", pos: fixed(SX.resolve, 7.3, -4.4) },

  ...(["A", "B", "C"] as const).map((a, n): Label => ({
    id: `s-${a}`, kind: "sm", ch: 5, text: fmt(hederaRatings[a]),
    pos: () => [[pillar.xA, pillar.xB, pillar.xC][n], scaleGrowth() * [pillar.A, pillar.B, pillar.C][n] + 5.4 + (n === 0 ? 0.7 : 0), pillar.z],
  })),

  { id: "g5", kind: "sm", ch: 6, text: "$5", pos: fixed(SX.gate - 0.2, 5.35, 6.9) },
  { id: "g25", kind: "sm", ch: 6, text: "$25", pos: fixed(SX.gate - 0.2, 8.0, 6.9) },
  { id: "g100", kind: "sm", ch: 6, text: "$100", pos: fixed(SX.gate - 0.2, 10.4, 6.9) },
  { id: "g6", kind: "sm", ch: 6, text: "$6", pos: () => [rt[0].x, rt[0].y + 2.9 * rt[0].s + 2.1 * rt[0].s * 0.62, rt[0].z] },
  { id: "verdict", kind: "verdict", ch: 6, text: "A carries a $6 action · ceiling is $5", pos: fixed(SX.gate - 0.2, 12.3, 2) },

  { id: "m1", kind: "sm", ch: 7, text: "Rating lookup · 0.001 HBAR", pos: fixed(kioskX, 4.2, -3.3) },
  { id: "m2", kind: "sm", ch: 7, text: "Volatility quote · 0.01 HBAR", pos: fixed(stallX, 4.2, -3.3) },

  { id: "l1", kind: "screen", ch: 8, lines: ["recomputed = on-chain", "commits stamped before deadline", "no reveal leaked early", "outcome read from the feed"], pos: fixed(SX.verify + 2.6, 3.5, -5.0) },
  { id: "l2", kind: "sm", ch: 8, text: "removed name (drill)", pos: fixed(hx, 3.8, 1.4) },
];

const v = new THREE.Vector3();

/** Projects each label's 3D anchor to the screen. Called from the camera rig, once per frame, after the camera moved. */
let revealed = false;
export function projectLabels(camera: THREE.Camera, w: number, h: number, els: Map<string, HTMLElement>) {
  if (!revealed && els.size > 0) {
    revealed = true;
    document.querySelector(".labels")?.setAttribute("data-ready", "");
  }
  for (const l of LABELS) {
    const el = els.get(l.id);
    if (!el) continue;
    const p = l.pos();
    v.set(p[0], p[1], p[2]).project(camera);
    el.style.transform = `translate3d(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px, 0) translate(-50%, -50%)`;
  }
}

export const labelEls = new Map<string, HTMLElement>();

export function Labels() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => () => { labelEls.clear(); revealed = false; }, []);
  return (
    <div className="labels" ref={root} aria-hidden="true">
      {LABELS.map((l) => {
        const common = { ref: (el: HTMLDivElement | null) => { if (el) labelEls.set(l.id, el); }, "data-ch": l.ch, "data-i": l.i };
        if (l.kind === "screen") {
          return (
            <div key={l.id} {...common} className="lbl screen">
              <b>{l.lines![0]}</b>
              {l.lines!.slice(1).map((t, n) => <span key={n} className={n > 0 ? "ok" : undefined}>{t}</span>)}
            </div>
          );
        }
        if (l.kind === "verdict") return <div key={l.id} {...common} className="lbl verdict" id="verdict" data-bad="0">{l.text}</div>;
        const cls = l.kind === "station" ? "lbl pill station" : l.kind === "sm" ? "lbl pill pill-sm" : "lbl pill";
        return (
          <div key={l.id} {...common} className={cls}>
            {l.kind !== "sm" && <span className="dot" />}
            {l.text}
          </div>
        );
      })}
    </div>
  );
}

export { lerp };
