import { chapters } from "../content/chapters";
import { hederaRatings } from "../content/data";

export const N = chapters.length;

/** Stations sit along +x. With the isometric camera the chain runs from upper-left to lower-right. */
export const SX = { registry: -24, commit: -17, reveal: -10, resolve: -3, score: 4, gate: 11, market: 18, verify: 25 } as const;
export const STAGE = { cx: 1, len: 70, depth: 17 };

export type Mode = "idle" | "wave" | "point";
export interface AgentK { x: number; y: number; z: number; s: number; ry: number; mode: Mode }
export interface Key { cam: { x: number; y: number; zoom: number }; a: [AgentK, AgentK, AgentK, AgentK]; sky: [string, string] }

const P = Math.PI;
const ag = (x: number, z: number, s: number, ry = P / 4, mode: Mode = "idle", y = 0): AgentK => ({ x, y, z, s, ry, mode });
const hidden = (x = 0, z = 0): AgentK => ag(x, z, 0);

// pillar heights for the score chapter come from the real Hedera ratings
export const pillar = {
  A: Math.max(0.12, (hederaRatings.A / 1000) * 1.25),
  B: Math.max(0.12, (hederaRatings.B / 1000) * 1.25),
  C: 0.12,
  xA: 1.6, xB: 4.1, xC: 6.6, z: 0.4,
};

export const K: Key[] = [
  // 0 hero: the whole stage, agents at the registry end
  { cam: { x: 3, y: 0, zoom: 12.6 }, sky: ["#F1D9BC", "#BCCFD2"],
    a: [ag(-20.4, 5.4, 3.5, P / 4, "wave"), ag(-24.6, 3.0, 3.0), ag(-27.6, 4.6, 3.0), hidden(-24, 3)] },
  // 1 registry
  { cam: { x: SX.registry, y: 1.6, zoom: 60 }, sky: ["#F3DCC2", "#C6D3D2"],
    a: [ag(SX.registry, 1.7, 2.0, P * 0.72), ag(SX.registry - 2.9, 3.3, 1.25), ag(SX.registry + 2.9, 3.3, 1.25), hidden(SX.registry, 4)] },
  // 2 commit / seal
  { cam: { x: SX.commit, y: 1.6, zoom: 60 }, sky: ["#E5DFD3", "#AEC6D6"],
    a: [ag(SX.commit, 1.7, 2.0, P * 0.72), ag(SX.commit - 2.9, 3.3, 1.25), ag(SX.commit + 2.9, 3.3, 1.25), hidden(SX.commit, 4)] },
  // 3 reveal
  { cam: { x: SX.reveal, y: 1.6, zoom: 60 }, sky: ["#DCDDE0", "#9DB7CF"],
    a: [ag(SX.reveal, 1.7, 2.0, P / 4, "point"), ag(SX.reveal - 2.9, 3.3, 1.25), ag(SX.reveal + 2.9, 3.3, 1.25), hidden(SX.reveal, 4)] },
  // 4 oracle
  { cam: { x: SX.resolve, y: 2.2, zoom: 52 }, sky: ["#CFD9E6", "#86A5C9"],
    a: [ag(SX.resolve, 2.6, 1.7, P * 0.72), ag(SX.resolve - 3.2, 3.4, 1.3, P * 0.72), ag(SX.resolve + 3.2, 3.4, 1.3, P * 0.72), hidden(SX.resolve, 5)] },
  // 5 score: agents stand on columns whose heights are their real ratings
  { cam: { x: SX.score + 0.5, y: 2.4, zoom: 50 }, sky: ["#E9DCCB", "#B6C7C4"],
    a: [ag(SX.score - 2.4, pillar.z, 1.5, P / 4, "wave", pillar.A), ag(SX.score + 0.1, pillar.z, 1.5, P / 4, "idle", pillar.B), ag(SX.score + 2.6, pillar.z, 1.5, P / 4, "idle", pillar.C), hidden(SX.score, 4)] },
  // 6 gate: agent A's walk is driven by the chapter's sub-progress (see frame())
  { cam: { x: SX.gate, y: 2.6, zoom: 50 }, sky: ["#F2D4B4", "#A9BED0"],
    a: [ag(SX.gate - 3.5, 1.5, 1.7, P / 2), ag(SX.gate + 3.5, 4.2, 1.2, -P / 3), ag(SX.gate + 5.5, 4.0, 1.2, -P / 3), hidden(SX.gate, 5)] },
  // 7 market: a visitor buys a rating, agent A pays for its data
  { cam: { x: SX.market, y: 1.8, zoom: 54 }, sky: ["#EAD7C0", "#B9CBC0"],
    a: [ag(SX.market + 3.3, 1.9, 1.9, P * 0.72), ag(SX.market - 3.6, 4.2, 1.2), ag(SX.market - 5.4, 4.0, 1.2), ag(SX.market - 2.5, 1.9, 1.5, P * 0.72)] },
  // 8 ledger: verify lens, and a throwaway name falling through the prune hatch
  { cam: { x: SX.verify + 0.5, y: 1.8, zoom: 54 }, sky: ["#D5D9E4", "#8FA0B8"],
    a: [ag(SX.verify - 1.6, 1.9, 1.9, P * 0.72), ag(SX.verify - 4.2, 3.9, 1.2), ag(SX.verify - 5.8, 3.4, 1.2), ag(SX.verify + 3.6, 1.4, 1.5, P / 4)] },
  // 9 limits: pull back, agents wave goodbye
  { cam: { x: 19, y: 1.2, zoom: 20 }, sky: ["#DDD3D8", "#8B97AE"],
    a: [ag(23.4, 2.4, 2.1, P / 4, "wave"), ag(20.4, 3.6, 1.7), ag(26.4, 3.6, 1.7), hidden(30, 3)] },
];

export const view = { f: 0, ch: 0, t: 0, sub: 0, vw: 1440, vh: 900, lock: false, snap: false, camX: 0, zoomN: 20 };
export const HOLD = 0.62;

const sm = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Maps the scroll position (in chapters) to: current chapter, transition blend t, and in-chapter progress sub. */
export function locate(f: number) {
  const clamped = Math.min(Math.max(f, 0), N - 1 + HOLD);
  const k = Math.min(N - 1, Math.floor(clamped));
  const u = clamped - k;
  const t = k >= N - 1 ? 0 : sm((u - HOLD) / (1 - HOLD));
  const sub = Math.min(1, u / HOLD);
  return { k, t, sub };
}

export function sceneScale() {
  return Math.min(1.5, Math.max(view.vw < 760 ? 0.56 : 0.38, Math.min(view.vw / 1100, view.vh / 800)));
}

/** hex -> [r,g,b] 0..1 for sky lerping */
export function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
export const skyRgb = K.map((k) => [hexToRgb(k.sky[0]), hexToRgb(k.sky[1])]);

export const sideValue = chapters.map((c, i) => (c.side === "left" ? -1 : 1) * (i === 0 ? 1.1 : 1));

export const colors = {
  A: { body: "#3D5AFE", head: "#7C90FF" },
  B: { body: "#F4B03A", head: "#F8CC74" },
  C: { body: "#2BA57E", head: "#63C7A4" },
  D: { body: "#7D8A99", head: "#A5B0BD" },
};

/** runtime positions, written by the agents each frame and read by props (gate crate, coins, lens) */
export const rt = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, z: 0, s: 1 }));
