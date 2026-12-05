import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import * as THREE from "three";
import { K, N, SX, view, locate, lerp, rt, liveHeights, type AgentK } from "./world";

const clay = (color: string, rough = 0.88) => <meshStandardMaterial color={color} roughness={rough} metalness={0} />;
const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/** Agent A's walk through the gate chapter is a small story told by the chapter's sub-progress. */
export function gateWalk(s: number): number {
  const g = SX.gate;
  if (s < 0.22) return lerp(g - 4.8, g - 1.25, smooth(s / 0.22));
  if (s < 0.5) return g - 1.25 - 0.5 * Math.sin(((s - 0.22) / 0.28) * Math.PI);
  if (s < 0.8) return g - 1.25;
  return lerp(g - 1.25, g + 5.2, smooth((s - 0.8) / 0.2));
}

function keyFor(i: number, k: number, sub: number): AgentK {
  const base = K[Math.min(N - 1, k)].a[i];
  if (i === 0 && k === 6) return { ...base, x: gateWalk(sub), z: 1.6, ry: Math.PI / 2 };
  if (k === 5 && i < 3) return { ...base, y: liveHeights()[i] };
  if (i === 3 && k === 8) return { ...base, y: -8 * smooth((sub - 0.45) / 0.35) };
  return base;
}

export function Agent({ index, palette, phase = 0 }: { index: number; palette: { body: string; head: string }; phase?: number }) {
  const root = useRef<THREE.Group>(null!);
  const body = useRef<THREE.Group>(null!);
  const armL = useRef<THREE.Group>(null!);
  const armR = useRef<THREE.Group>(null!);
  const legL = useRef<THREE.Group>(null!);
  const legR = useRef<THREE.Group>(null!);
  const eyes = useRef<THREE.Group>(null!);
  const st = useRef({ x: 0, y: 0, z: 0, s: 0, ry: 0, init: false, walk: 0, gait: 0, nextBlink: 2 + phase });

  useFrame(({ clock }, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const { k, t, sub } = locate(view.f);
    const a = keyFor(index, k, sub);
    const b = keyFor(index, k + 1, 0);
    const tgt = { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), s: lerp(a.s, b.s, t), ry: lerp(a.ry, b.ry, t) };
    const mode = t > 0.5 ? b.mode : a.mode;
    const s = st.current;
    if (!s.init) { Object.assign(s, tgt, { init: true }); }
    const lam = view.snap ? 1000 : 9;
    const px = s.x, pz = s.z;
    s.x = THREE.MathUtils.damp(s.x, tgt.x, lam, dt);
    s.z = THREE.MathUtils.damp(s.z, tgt.z, lam, dt);
    s.y = THREE.MathUtils.damp(s.y, tgt.y, lam, dt);
    s.s = THREE.MathUtils.damp(s.s, tgt.s, lam, dt);
    const vx = (s.x - px) / Math.max(dt, 1e-4), vz = (s.z - pz) / Math.max(dt, 1e-4);
    const speed = Math.hypot(vx, vz);
    s.walk = THREE.MathUtils.damp(s.walk, Math.min(1, speed / 3.5), 10, dt);
    s.gait += dt * (4 + speed * 1.1) * (s.walk > 0.05 ? 1 : 0);

    // facing: walk direction while moving, keyframe facing when still
    const face = speed > 1.2 ? Math.atan2(vx, vz) : tgt.ry;
    let dRy = face - s.ry; dRy = Math.atan2(Math.sin(dRy), Math.cos(dRy));
    s.ry += dRy * Math.min(1, dt * 7);

    const g = root.current;
    g.visible = s.s > 0.02;
    g.position.set(s.x, s.y, s.z);
    g.scale.setScalar(Math.max(s.s, 0.0001));
    g.rotation.y = s.ry;
    rt[index].x = s.x; rt[index].y = s.y; rt[index].z = s.z; rt[index].s = s.s;

    const time = clock.elapsedTime + phase;
    const w = s.walk;
    const swing = Math.sin(s.gait * 2) * 0.75 * w;
    legL.current.rotation.x = swing;
    legR.current.rotation.x = -swing;
    body.current.position.y = Math.abs(Math.sin(s.gait * 2)) * 0.07 * w + Math.sin(time * 1.8) * 0.018 * (1 - w);
    body.current.rotation.z = Math.sin(s.gait * 2) * 0.05 * w;
    armL.current.rotation.set(-swing * 0.8, 0, -0.12);
    if (mode === "wave") armR.current.rotation.set(0, 0, 2.55 + Math.sin(time * 7) * 0.28);
    else if (mode === "point") armR.current.rotation.set(-1.35, 0, 0.12);
    else armR.current.rotation.set(swing * 0.8, 0, 0.12);

    s.nextBlink -= dt;
    const blink = s.nextBlink < 0.12 ? 0.1 : 1;
    if (s.nextBlink < 0) s.nextBlink = 2.5 + Math.random() * 3;
    eyes.current.scale.y = THREE.MathUtils.lerp(eyes.current.scale.y, blink, 0.5);
  });

  return (
    <group ref={root}>
      <group ref={body}>
        <RoundedBox args={[0.92, 0.98, 0.72]} radius={0.3} smoothness={5} position={[0, 1.18, 0]}>{clay(palette.body)}</RoundedBox>
        <RoundedBox args={[0.5, 0.3, 0.06]} radius={0.1} smoothness={4} position={[0, 1.12, 0.37]}>{clay(palette.head)}</RoundedBox>
        <RoundedBox args={[1.08, 0.86, 0.86]} radius={0.32} smoothness={5} position={[0, 2.08, 0]}>{clay(palette.head)}</RoundedBox>
        <RoundedBox args={[0.82, 0.5, 0.06]} radius={0.16} smoothness={4} position={[0, 2.08, 0.43]}>
          <meshStandardMaterial color="#1B2431" roughness={0.45} />
        </RoundedBox>
        <group ref={eyes} position={[0, 2.1, 0.47]}>
          {[-0.2, 0.2].map((x) => (
            <mesh key={x} position={[x, 0, 0]}>
              <capsuleGeometry args={[0.055, 0.1, 4, 8]} />
              <meshStandardMaterial color="#E8FBFF" emissive="#BFF3FF" emissiveIntensity={1.6} />
            </mesh>
          ))}
        </group>
        <mesh position={[0, 2.68, 0]}><cylinderGeometry args={[0.03, 0.03, 0.32, 8]} />{clay("#55626F", 0.6)}</mesh>
        <mesh position={[0, 2.9, 0]}>
          <sphereGeometry args={[0.1, 16, 16]} />
          <meshStandardMaterial color={palette.body} emissive={palette.body} emissiveIntensity={0.6} roughness={0.5} />
        </mesh>
        <group ref={armL} position={[-0.58, 1.55, 0]}>
          <mesh position={[0, -0.25, 0]}><capsuleGeometry args={[0.13, 0.4, 6, 12]} />{clay(palette.body)}</mesh>
        </group>
        <group ref={armR} position={[0.58, 1.55, 0]}>
          <mesh position={[0, -0.25, 0]}><capsuleGeometry args={[0.13, 0.4, 6, 12]} />{clay(palette.body)}</mesh>
        </group>
      </group>
      <group ref={legL} position={[-0.23, 0.72, 0]}>
        <mesh position={[0, -0.3, 0]}><capsuleGeometry args={[0.15, 0.3, 6, 12]} />{clay("#55626F", 0.8)}</mesh>
        <RoundedBox args={[0.36, 0.16, 0.52]} radius={0.07} smoothness={3} position={[0, -0.62, 0.07]}>{clay("#3A4552")}</RoundedBox>
      </group>
      <group ref={legR} position={[0.23, 0.72, 0]}>
        <mesh position={[0, -0.3, 0]}><capsuleGeometry args={[0.15, 0.3, 6, 12]} />{clay("#55626F", 0.8)}</mesh>
        <RoundedBox args={[0.36, 0.16, 0.52]} radius={0.07} smoothness={3} position={[0, -0.62, 0.07]}>{clay("#3A4552")}</RoundedBox>
      </group>
    </group>
  );
}
