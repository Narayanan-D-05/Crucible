import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, PerformanceMonitor } from "@react-three/drei";
import { EffectComposer, N8AO, SMAA } from "@react-three/postprocessing";
import * as THREE from "three";
import { K, N, view, locate, lerp, sceneScale, sideValue, skyRgb } from "./world";
import { Stage } from "./Stage";
import { Agent } from "./Agent";
import { colors } from "./world";
import { updateDom } from "../dom";
import { projectLabels, labelEls } from "./Labels";

const DIR = new THREE.Vector3(1, 0.95, 1).normalize().multiplyScalar(60);

function Rig() {
  const { camera, size } = useThree();
  const first = useRef(true);
  const cam = camera as THREE.OrthographicCamera;
  useEffect(() => { view.vw = size.width; view.vh = size.height; }, [size]);
  useFrame((_, dt0) => {
    const dt = Math.min(dt0, 0.1);
    const { k, t, sub } = locate(view.f);
    view.ch = k; view.t = t; view.sub = sub;
    const a = K[k], b = K[Math.min(N - 1, k + 1)];
    const tx = lerp(a.cam.x, b.cam.x, t), ty = lerp(a.cam.y, b.cam.y, t);
    const zoomN = lerp(a.cam.zoom, b.cam.zoom, t);
    view.camX = tx; view.zoomN = zoomN;
    const zoom = zoomN * sceneScale() * view.zoomMul;
    cam.position.set(tx + DIR.x, ty + DIR.y, DIR.z);
    cam.lookAt(tx, ty, 0);
    cam.zoom = first.current || view.snap ? zoom : THREE.MathUtils.damp(cam.zoom, zoom, 7, dt);
    first.current = false;
    // shift the focus away from the text card: sideways on desktop, upward on phones
    const side = view.forceSide ?? lerp(sideValue[k], sideValue[Math.min(N - 1, k + 1)], t);
    const narrow = size.width < 760;
    cam.setViewOffset(size.width, size.height, narrow ? 0 : side * size.width * 0.17, narrow ? size.height * 0.2 : -view.yShift * size.height, size.width, size.height);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    projectLabels(cam, size.width, size.height, labelEls);

    // sky gradient follows the story
    const sa = skyRgb[k], sb = skyRgb[Math.min(N - 1, k + 1)];
    const mix = (i: 0 | 1) => sa[i].map((v, j) => lerp(v, sb[i][j], t));
    updateDom(k, t, sub, view.f, mix(0), mix(1));
  });
  return null;
}

export function Scene() {
  // lighter mode (no ambient occlusion, 1x pixels) for slow GPUs or ?lowfx
  const [low, setLow] = useState(() => new URLSearchParams(window.location.search).has("lowfx"));
  return (
    <Canvas
      orthographic
      dpr={low ? 1 : [1, 1.75]}
      camera={{ position: [60, 57, 60], zoom: 22, near: 0.1, far: 400 }}
      gl={{ alpha: true, antialias: low, powerPreference: "high-performance" }}
      aria-hidden="true"
    >
      <Rig />
      <PerformanceMonitor onDecline={() => setLow(true)} flipflops={2} />
      <hemisphereLight args={["#FFF3E2", "#8FA3B0", 1.15]} />
      <directionalLight position={[14, 22, 9]} intensity={2.3} color="#FFF1DC" />
      <directionalLight position={[-12, 9, -8]} intensity={0.55} color="#BFD3F2" />
      <Stage />
      <Agent index={0} palette={colors.A} phase={0} />
      <Agent index={1} palette={colors.B} phase={1.3} />
      <Agent index={2} palette={colors.C} phase={2.1} />
      <Agent index={3} palette={colors.D} phase={0.7} />
      <ContactShadows position={[1, 0.08, 0]} scale={[76, 24]} far={8} blur={2.6} opacity={0.5} resolution={1024} frames={Infinity} color="#4A3F33" />
      {!low && (
        <EffectComposer multisampling={0} enableNormalPass={false}>
          <N8AO aoRadius={1.6} distanceFalloff={1} intensity={2.4} quality="medium" color="#6B5A48" />
          <SMAA />
        </EffectComposer>
      )}
    </Canvas>
  );
}
