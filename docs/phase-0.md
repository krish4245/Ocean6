# Phase 0

## Stack and scope

The active entry point is `src/main.jsx`, which starts `src/fft/app/main.ts`. It uses Three.js 0.186.1, Vite 7.3.8, WebGL2 shaders and a custom hull rigid body with GPU displacement readback. The React/Rapier scene in `src/App.jsx` is a separate, inactive implementation. The active game retains its ramps, rings, score, combo and nitro systems.

WebGPU is detected in the diagnostics panel, but the FFT passes and readbacks currently use WebGL2. A WebGPU renderer requires a separate compute and readback implementation. The current renderer still requires WebGL2 with `EXT_color_buffer_float`.

## Changes

- Added a 60 Hz frame budget, startup sampling, automatic quality selection and dynamic resolution from 60% to 100% of the tier's capped pixel ratio.
- Added manual quality selection and optional GPU timing. Press **F3** or select **Performance** to open the panel. The HUD reports frame interval, CPU submission time, draw calls, triangles, texture count, render scale and an estimated FFT texture budget.
- Added four quality profiles and fourth-cascade shader bindings for Ultra. The existing `max` API tier remains available for compatibility.
- Paused rendering and audio while the tab is hidden, cleared held input on return, and reset frame timing. Frame deltas remain clamped to 50 ms.
- Added a Midday preset. Selecting any preset stops the existing automatic color cycle so its appearance stays stable. **G** toggles the cycle.
- Added TypeScript checking, unit tests and a generated [dependency license inventory](dependency-licenses.md). Asset provenance is in the [asset inventory](asset-licenses.md).

## Quality profiles

| Tier | FFT cascades | FFT sizes | Mesh segments | Shadows | SSR | Spray and rain | Max DPR |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 1 | 128 | 16 | Off | Off | Off | 1.0 |
| Medium | 2 | 128, 128 | 24 | Off | Off | Off | 1.25 |
| High | 3 | 256, 256, 128 | 64 | 512² | Optional | On if enabled | 1.5 |
| Ultra | 4 | 256, 256, 256, 128 | 64 | 1024² | Optional | On if enabled | 1.5 |

SSR is opt-in. Persistent foam is available on High and Ultra. The existing spray pool has 576 slots. Clouds still use the existing procedural sky shader at every tier. Temporal or morphological antialiasing and tier-specific cloud and particle budgets remain future work. The legacy `max` tier retains its previous three-cascade configuration.

The benchmark discards the first 600 ms of samples, then samples roughly two seconds of the live scene. GPU timing is used when the timer extension is available. Without it the initial choice is conservative. Sustained overload can lower the automatic tier after resolution reaches its floor. Manual tier selection disables automatic tier changes while dynamic resolution remains active.

## Validation

`npm test` passes seven tests. `npm run typecheck` and `npm run build` pass. Vite emits a large-chunk warning. The development server was started at `http://127.0.0.1:5173/`.

Browser verification was blocked by a saved browser permission or managed policy denying the local origin. No Midday or Sunset screenshots, visual comparison, or hardware FPS measurements were obtained. The reference images mentioned in the task were not included in the provided attachment. GPU shader execution and the 60 FPS target remain unverified.

## Tunables and next phase

Edit `src/fft/core/params.ts` for tier limits and `src/fft/app/performance.ts` for the frame budget, scale floor, benchmark thresholds and adjustment intervals. The panel exposes the existing ocean settings and pixel-ratio cap.

Phase 1 can focus on water shading and sky presets, after browser rendering is available for verification. WebGPU compute, worker-based physics and asset decoding, compressed textures, shader warmup and hardware profiling remain open work. Phase 2 can use the included [Mint twin-outboard boat](https://mint.gg/free-3d-models/center-console-fishing-boat).
