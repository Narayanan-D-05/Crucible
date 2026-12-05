# Crucible web: the 3D explainer

A scroll-driven Three.js story: three clay agents walk a workshop stage, one station per step of the Crucible loop.
Scrolling moves the camera, walks the agents, and enlarges the one in focus. Every number and link on the page is a real
value from the live Sepolia and Hedera testnet deployments (see `src/content/data.ts`).

```
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build
```

Stack: React 19, Three.js with React Three Fiber, drei (soft contact shadows), postprocessing (N8AO ambient occlusion),
Lenis (smooth scroll). No models or textures are downloaded: the agents and props are built from rounded primitives.

## How the scroll drives the scene
- `src/content/chapters.ts` is the copy. Each chapter is a section of scroll length (see `LEN` in `src/App.tsx`).
- `src/scene/world.ts` holds one keyframe per chapter (camera target and zoom, position, scale and pose of each agent, sky colours).
  `locate(f)` turns the scroll position into a chapter, a blend between chapters and an in-chapter progress.
- The gate chapter is a small story driven by that in-chapter progress: the crate meets the bar, the bar turns red,
  the rating rises, the bar lifts, the crate passes.
- Labels are plain DOM, projected from 3D anchors each frame (`src/scene/Labels.tsx`), not drei `Html`.

## Quality and accessibility
- Adaptive quality: a slow GPU drops to a lighter mode (no ambient occlusion, 1x pixel ratio). Force it with `?lowfx`.
- `prefers-reduced-motion` turns off scroll smoothing. Text is real DOM, the canvas is `aria-hidden`, focus rings are visible.
- Phones get bottom-sheet cards and a taller scene.

## Test hook
Open with `?debug` and call `window.__setF(6.22)` to pin the story position (chapter number plus progress) and skip easing.
Used for visual checks; it does nothing without the flag.
