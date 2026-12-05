import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import * as THREE from "three";
import { SX, STAGE, view, locate, lerp, rt, pillar, colors, liveHeights, boardRt } from "./world";

const SAND = "#E6D5BF", SAND_D = "#B9A58C", PAD = "#D9C6AA", LANE = "#EFE3D0", WOOD = "#C4AA8C", SLATE = "#9FB4BB", PAPER = "#F7F2E9", INK = "#1D2A35";
const ease = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

type V3 = [number, number, number];
function Clay({ p, s, c, r = 0.12, rot }: { p: V3; s: V3; c: string; r?: number; rot?: V3 }) {
  return (
    <RoundedBox args={s} radius={Math.min(r, Math.min(...s) / 2 - 0.001)} smoothness={4} position={p} rotation={rot}>
      <meshStandardMaterial color={c} roughness={0.9} />
    </RoundedBox>
  );
}

/** A dark board whose text is painted onto a texture lying on its face: it can never drift off the surface. */
function Board3D({ p, size, lines: linesProp, rot = Math.PI / 4, live }: { p: V3; size: [number, number]; lines: string[]; rot?: number; live?: () => { lines: string[]; version: number } }) {
  const { canvas, tex } = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = Math.round((1280 * size[1]) / size[0]);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return { canvas, tex };
  }, [size]);
  const drawRef = useRef<(l: string[]) => void>(() => {});
  const seen = useRef(-1);
  useFrame(() => {
    if (!live) return;
    const cur = live();
    if (cur.version !== seen.current) { seen.current = cur.version; drawRef.current(cur.lines); }
  });
  useEffect(() => {
    let alive = true;
    const draw = (override?: string[]) => {
      const lines = override ?? live?.().lines ?? linesProp;
      const ctx = canvas.getContext("2d")!;
      const W = canvas.width, H = canvas.height, pad = W * 0.07;
      ctx.clearRect(0, 0, W, H);
      ctx.textBaseline = "top";
      ctx.fillStyle = "#FFFFFF";
      ctx.font = `700 ${H * 0.17}px "Bricolage Grotesque Variable", system-ui, sans-serif`;
      ctx.fillText(lines[0], pad, H * 0.14, W - pad * 2);
      lines.slice(1).forEach((t, i) => {
        ctx.font = `500 ${H * 0.082}px "JetBrains Mono", ui-monospace, monospace`;
        ctx.fillStyle = i === 0 ? "#E8F1F4" : "#8BE3B5";
        ctx.fillText(t, pad, H * (0.42 + i * 0.17), W - pad * 2);
      });
      tex.needsUpdate = true;
    };
    drawRef.current = draw;
    draw();
    Promise.all([document.fonts.load('700 40px "Bricolage Grotesque Variable"'), document.fonts.load('500 20px "JetBrains Mono"')]).then(() => alive && draw());
    return () => { alive = false; };
  }, [canvas, tex, linesProp, live]);
  return (
    <group position={p} rotation={[0, rot, 0]}>
      <Clay p={[0, 0, 0]} s={[size[0], size[1], 0.3]} c="#1B2431" r={0.18} />
      <mesh position={[0, 0, 0.16]}>
        <planeGeometry args={[size[0] * 0.96, size[1] * 0.96]} />
        <meshBasicMaterial map={tex} transparent toneMapped={false} />
      </mesh>
    </group>
  );
}

const REVEAL_LINES = ["P(YES) 97%", "reveal matches the sealed fingerprint", "reasoning hash equal"];
const LEDGER_LINES = ["recomputed = on-chain", "commits stamped before deadline", "no reveal leaked early", "outcome read from the feed"];

function Floor() {
  return (
    <group>
      <Clay p={[STAGE.cx, -0.7, 0]} s={[STAGE.len, 1.4, STAGE.depth]} c={SAND} r={0.6} />
      <Clay p={[STAGE.cx, -1.85, 0]} s={[STAGE.len - 5, 1.1, STAGE.depth - 3]} c={SAND_D} r={0.5} />
      <Clay p={[STAGE.cx, 0.03, 2.5]} s={[STAGE.len - 6, 0.06, 3.8]} c={LANE} r={0.02} />
      {Object.values(SX).map((x) => (
        <mesh key={x} position={[x, 0.05, -0.2]} receiveShadow>
          <cylinderGeometry args={[3.4, 3.5, 0.1, 48]} />
          <meshStandardMaterial color={PAD} roughness={0.95} />
        </mesh>
      ))}
    </group>
  );
}

function Registry() {
  const x = SX.registry;
  return (
    <group>
      <Clay p={[x, 0.6, -3.4]} s={[4.8, 1.2, 1.8]} c={WOOD} />
      <Clay p={[x, 1.25, -3.4]} s={[5.0, 0.18, 2.0]} c={PAPER} r={0.08} />
      <Clay p={[x, 2.15, -3.95]} s={[3.5, 1.0, 0.16]} c="#FFFFFF" r={0.07} />
      {[0, 1, 2].map((i) => <Clay key={i} p={[x + 1.5, 1.38 + i * 0.1, -3.1]} s={[1.0, 0.08, 0.65]} c={["#7C90FF", "#F8CC74", "#63C7A4"][i]} r={0.03} rot={[0, 0.2 * i, 0]} />)}
      <Clay p={[x - 3.6, 2.0, -5.2]} s={[1.6, 4.0, 1.1]} c={SLATE} />
      {[0, 1, 2, 3].map((i) => <Clay key={i} p={[x - 3.6, 0.7 + i * 0.95, -4.58]} s={[1.3, 0.62, 0.1]} c={PAPER} r={0.05} />)}
    </group>
  );
}

function Commit() {
  const x = SX.commit;
  const ring = useRef<THREE.Mesh>(null!);
  useFrame((_, dt) => { ring.current.rotation.z += dt * 0.8; ring.current.rotation.x = Math.PI / 2.3; });
  return (
    <group>
      <mesh position={[x, 0.55, -3.4]}><cylinderGeometry args={[2.0, 1.9, 1.1, 40]} /><meshStandardMaterial color={WOOD} roughness={0.9} /></mesh>
      <mesh position={[x, 1.15, -3.4]}><cylinderGeometry args={[2.15, 2.15, 0.14, 40]} /><meshStandardMaterial color={PAPER} roughness={0.9} /></mesh>
      {[-0.95, 0, 0.95].map((dx, i) => (
        <group key={i} position={[x + dx, 1.28, -3.4 + (i === 1 ? 0.4 : -0.1)]} rotation={[0, (i - 1) * 0.35, 0]}>
          <Clay p={[0, 0, 0]} s={[0.95, 0.1, 0.64]} c="#FFFFFF" r={0.04} />
          <mesh position={[0, 0.08, 0]}><cylinderGeometry args={[0.15, 0.15, 0.05, 20]} /><meshStandardMaterial color={[colors.A.body, colors.B.body, colors.C.body][i]} roughness={0.5} /></mesh>
        </group>
      ))}
      <mesh position={[x + 3.4, 2.4, -4.6]}><cylinderGeometry args={[0.8, 0.95, 4.8, 6]} /><meshStandardMaterial color={SLATE} roughness={0.85} /></mesh>
      <mesh ref={ring} position={[x + 3.4, 5.4, -4.6]}>
        <torusGeometry args={[1.35, 0.1, 12, 48]} />
        <meshStandardMaterial color="#FFFFFF" emissive="#9CC3FF" emissiveIntensity={0.7} roughness={0.4} />
      </mesh>
    </group>
  );
}

function Reveal() {
  const x = SX.reveal;
  const lid = useRef<THREE.Group>(null!);
  useFrame(() => {
    const { k, t, sub } = locate(view.f);
    const open = k === 3 ? ease((sub - 0.15) / 0.3) : k > 3 ? 1 : k === 2 ? 0 : 0;
    lid.current.rotation.x = -open * 2.2 - (k === 2 ? t * 0.0 : 0);
  });
  return (
    <group>
      <Clay p={[x, 0.5, -3.2]} s={[2.6, 1.0, 1.9]} c={WOOD} />
      <Clay p={[x, 1.2, -3.2]} s={[2.0, 0.5, 1.5]} c={PAPER} />
      <group position={[x, 1.55, -3.2]}>
        <Clay p={[0, 0, 0]} s={[1.2, 0.08, 0.8]} c="#FFFFFF" r={0.03} />
        <group ref={lid} position={[0, 0.05, -0.4]}>
          <Clay p={[0, 0.02, 0.3]} s={[1.2, 0.06, 0.6]} c={colors.A.head} r={0.03} />
        </group>
      </group>
      <Board3D p={[x, 3.8, -5.0]} size={[5.4, 3.3]} lines={REVEAL_LINES} live={() => ({ lines: boardRt.reveal, version: boardRt.version })} />
    </group>
  );
}

function Oracle() {
  const x = SX.resolve;
  const ring = useRef<THREE.Group>(null!);
  const glow = useRef<THREE.PointLight>(null!);
  const chips = useRef<THREE.Group>(null!);
  useFrame(({ clock }, dt) => {
    ring.current.rotation.y += dt * 0.6;
    chips.current.rotation.y -= dt * 0.9;
    glow.current.intensity = 14 + Math.sin(clock.elapsedTime * 2) * 4;
  });
  return (
    <group>
      <mesh position={[x, 0.7, -4.4]}><cylinderGeometry args={[1.7, 1.9, 1.4, 6]} /><meshStandardMaterial color={SLATE} roughness={0.85} /></mesh>
      <mesh position={[x, 3.0, -4.4]}><cylinderGeometry args={[0.95, 1.25, 3.2, 6]} /><meshStandardMaterial color="#EEF2F3" roughness={0.85} /></mesh>
      <mesh position={[x, 5.3, -4.4]} rotation={[0, Math.PI / 6, 0]}>
        <cylinderGeometry args={[1.0, 1.0, 1.3, 6]} />
        <meshStandardMaterial color="#375BD2" emissive="#4A74FF" emissiveIntensity={1.2} roughness={0.4} />
      </mesh>
      <pointLight ref={glow} position={[x, 5.6, -3.4]} color="#7FA2FF" distance={14} decay={2} />
      <group ref={ring} position={[x, 3.4, -4.4]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[2.3, 0.07, 10, 64]} /><meshStandardMaterial color="#FFFFFF" roughness={0.5} /></mesh>
      </group>
      <group ref={chips} position={[x, 3.4, -4.4]}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <mesh key={i} position={[Math.cos((i / 6) * Math.PI * 2) * 2.3, 0, Math.sin((i / 6) * Math.PI * 2) * 2.3]}>
            <cylinderGeometry args={[0.28, 0.28, 0.14, 6]} />
            <meshStandardMaterial color="#4A74FF" emissive="#4A74FF" emissiveIntensity={0.6} roughness={0.4} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function Scale() {
  const x = SX.score;
  const cols = useRef<(THREE.Group | null)[]>([]);
  const xs = [pillar.xA, pillar.xB, pillar.xC];
  const pal = [colors.A.head, colors.B.head, colors.C.head];
  useFrame(() => {
    const { k, t } = locate(view.f);
    const g = k >= 5 ? 1 : k === 4 ? ease(t) : 0;
    const heights = liveHeights();
    cols.current.forEach((c, i) => { if (c) { c.scale.y = Math.max(0.001, g * heights[i]); c.position.y = (g * heights[i]) / 2; } });
  });
  return (
    <group>
      <Clay p={[x, 3.4, -5.4]} s={[9, 0.3, 0.3]} c={SLATE} rot={[0, 0, 0.0]} />
      <Clay p={[x, 1.9, -5.4]} s={[0.5, 3.8, 0.5]} c={SLATE} />
      {xs.map((px, i) => (
        <group key={i}>
          <group ref={(el) => { cols.current[i] = el; }} position={[px, 0.01, pillar.z]}>
            <RoundedBox args={[1.9, 1, 1.9]} radius={0.12} smoothness={4}><meshStandardMaterial color={pal[i]} roughness={0.9} /></RoundedBox>
          </group>
        </group>
      ))}
    </group>
  );
}

const BAR_Y = { five: 5.35, tf: 8.0 };
function Gate() {
  const x = SX.gate;
  const bar = useRef<THREE.Mesh>(null!);
  const barMat = useRef<THREE.MeshStandardMaterial>(null!);
  const crate = useRef<THREE.Group>(null!);
  const last = useRef(-1);
  useFrame(() => {
    const { k, sub } = locate(view.f);
    const s = k === 6 ? sub : k > 6 ? 1 : 0;
    const up = ease((s - 0.62) / 0.18);
    bar.current.position.y = lerp(BAR_Y.five, BAR_Y.tf, up);
    const hit = s > 0.22 && s < 0.5 ? 1 : 0;
    barMat.current.color.set(hit ? "#E4572E" : "#FFFFFF");
    barMat.current.emissive.set(hit ? "#E4572E" : "#000000");
    barMat.current.emissiveIntensity = hit ? 0.5 : 0;
    const a = rt[0];
    crate.current.visible = k === 6;
    crate.current.position.set(a.x, a.y + 2.9 * a.s + 0.55, a.z);
    crate.current.scale.setScalar(Math.max(a.s * 0.62, 0.01));
    const stage = s < 0.22 ? 0 : s < 0.5 ? 1 : s < 0.62 ? 2 : s < 0.8 ? 3 : 4;
    const el = document.getElementById("verdict");
    if (stage !== last.current && el) {
      last.current = stage;
      el.textContent = ["A carries a 1.5 HBAR action · ceiling is 1 HBAR", "Refused: ExceedsMandate(1.5, 1)", "Round won · rating 2,491", "Ceiling is now 5 HBAR", "The same 1.5 HBAR action clears"][stage];
      el.dataset.bad = stage === 1 ? "1" : "0";
    }
  });
  const post = (z: number) => <Clay p={[x - 0.2, 5.4, z]} s={[0.7, 10.8, 0.7]} c={SLATE} r={0.2} />;
  return (
    <group>
      {post(-1.9)}{post(5.9)}
      <mesh ref={bar} position={[x - 0.2, BAR_Y.five, 2.0]}>
        <boxGeometry args={[0.3, 0.3, 7.2]} />
        <meshStandardMaterial ref={barMat} color="#FFFFFF" roughness={0.6} />
      </mesh>
      <group ref={crate}>
        <Clay p={[0, 0, 0]} s={[1.9, 1.3, 1.9]} c={WOOD} r={0.2} />
        <Clay p={[0, 0.7, 0]} s={[2.0, 0.14, 2.0]} c={PAPER} r={0.06} />
      </group>
    </group>
  );
}

function Coins({ from, to, on }: { from: () => V3; to: V3; on: () => boolean }) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(({ clock }) => {
    const live = on();
    const a = from();
    refs.current.forEach((m, i) => {
      if (!m) return;
      m.visible = live;
      if (!live) return;
      const u = ((clock.elapsedTime * 0.45 + i / 4) % 1);
      m.position.set(lerp(a[0], to[0], u), lerp(a[1], to[1], u) + Math.sin(u * Math.PI) * 2.6, lerp(a[2], to[2], u));
      m.rotation.set(Math.PI / 2, clock.elapsedTime * 4 + i, 0);
    });
  });
  return (
    <group>
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} ref={(el) => { refs.current[i] = el; }}>
          <cylinderGeometry args={[0.3, 0.3, 0.08, 20]} />
          <meshStandardMaterial color="#F2C14E" emissive="#C99A1E" emissiveIntensity={0.35} roughness={0.35} metalness={0.2} />
        </mesh>
      ))}
    </group>
  );
}

function Market() {
  const x = SX.market;
  const onMarket = () => locate(view.f).k === 7;
  const kioskX = x - 2.5, stallX = x + 3.3;
  return (
    <group>
      <Clay p={[kioskX, 1.2, -3.6]} s={[3.4, 2.4, 2.0]} c={PAPER} />
      <Clay p={[kioskX, 2.65, -3.1]} s={[3.8, 0.3, 2.6]} c={colors.A.head} rot={[0.18, 0, 0]} r={0.1} />
      <Clay p={[stallX, 1.2, -3.6]} s={[3.4, 2.4, 2.0]} c={PAPER} />
      <Clay p={[stallX, 2.65, -3.1]} s={[3.8, 0.3, 2.6]} c={colors.B.head} rot={[0.18, 0, 0]} r={0.1} />
      <Coins from={() => [rt[3].x, rt[3].y + 2.2 * rt[3].s, rt[3].z]} to={[kioskX, 2.4, -2.6]} on={onMarket} />
      <Coins from={() => [rt[0].x, rt[0].y + 2.2 * rt[0].s, rt[0].z]} to={[stallX, 2.4, -2.6]} on={onMarket} />
    </group>
  );
}

function Ledger() {
  const x = SX.verify;
  const left = useRef<THREE.Group>(null!);
  const right = useRef<THREE.Group>(null!);
  const lens = useRef<THREE.Group>(null!);
  useFrame(({ clock }) => {
    const { k, sub } = locate(view.f);
    const open = k === 8 ? ease((sub - 0.3) / 0.25) : 0;
    left.current.rotation.z = open * 1.45;
    right.current.rotation.z = -open * 1.45;
    lens.current.position.x = x - 2.8 + Math.sin(clock.elapsedTime * 0.9) * 0.6;
  });
  const hx = x + 3.6;
  return (
    <group>
      <Clay p={[x - 2.8, 0.55, -4.0]} s={[1.6, 1.1, 1.6]} c={WOOD} />
      <group ref={lens} position={[x - 2.8, 3.6, -3.6]}>
        <mesh><torusGeometry args={[1.35, 0.15, 14, 48]} /><meshStandardMaterial color={INK} roughness={0.5} /></mesh>
        <mesh position={[0, 0, -0.02]}><circleGeometry args={[1.3, 40]} /><meshStandardMaterial color="#BFE3F2" transparent opacity={0.38} roughness={0.1} /></mesh>
        <mesh position={[-1.2, -1.55, 0]} rotation={[0, 0, 0.65]}><capsuleGeometry args={[0.13, 1.2, 6, 12]} /><meshStandardMaterial color={INK} roughness={0.6} /></mesh>
      </group>
      <Board3D p={[x + 2.6, 3.6, -5.2]} size={[6.0, 3.5]} lines={LEDGER_LINES} />
      <mesh position={[hx, 0.13, 1.4]}><boxGeometry args={[3.3, 0.04, 3.3]} /><meshStandardMaterial color="#0D141C" /></mesh>
      <group ref={left} position={[hx - 1.65, 0.17, 1.4]}><Clay p={[0.82, 0, 0]} s={[1.65, 0.1, 3.3]} c={WOOD} r={0.04} /></group>
      <group ref={right} position={[hx + 1.65, 0.17, 1.4]}><Clay p={[-0.82, 0, 0]} s={[1.65, 0.1, 3.3]} c={WOOD} r={0.04} /></group>
    </group>
  );
}

/** A station grows in as the camera nears it and shrinks away when far, so close-ups stay uncluttered.
 *  In the two overview shots everything is fully built. Scaling about the station's own x keeps child coordinates absolute. */
function Station({ x, children }: { x: number; children: React.ReactNode }) {
  const g = useRef<THREE.Group>(null!);
  useFrame(() => {
    const near = 1 - THREE.MathUtils.smoothstep(Math.abs(view.camX - x), 3.2, 6.2);
    const overview = THREE.MathUtils.smoothstep(40 - view.zoomN, 0, 18);
    const sc = Math.max(near, overview);
    g.current.position.x = x * (1 - sc);
    g.current.scale.setScalar(Math.max(sc, 0.0001));
    g.current.visible = sc > 0.01;
  });
  return <group ref={g}>{children}</group>;
}

export function Stage() {
  return (
    <group>
      <Floor />
      <Station x={SX.registry}><Registry /></Station>
      <Station x={SX.commit}><Commit /></Station>
      <Station x={SX.reveal}><Reveal /></Station>
      <Station x={SX.resolve}><Oracle /></Station>
      <Station x={SX.score}><Scale /></Station>
      <Station x={SX.gate}><Gate /></Station>
      <Station x={SX.market}><Market /></Station>
      <Station x={SX.verify}><Ledger /></Station>
    </group>
  );
}
