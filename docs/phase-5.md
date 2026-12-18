# Phase 5 · Rendering and performance

## Changes

The default entry point now tries Three.js WebGPU, then the WebGL2 Gerstner path, then the original WebGL2 FFT renderer. The modern WebGPU path evolves and transforms spectra with native compute kernels, packs displacement and persistent foam textures, and samples a bounded set of spectral modes for hull buoyancy. The WebGL2 fallback uses 16 deterministic Gerstner waves. Both modern paths share the clipmap, procedural sky, scene objects and post-processing.

The loading screen covers renderer initialization and shader compilation. WebGPU shader compilation and validation errors during startup trigger fallback. The performance panel reports observed frame intervals, CPU submission time, draw calls, triangles, render scale and estimated FFT texture usage. GPU timing is available when the adapter supports timestamp queries. Startup sampling and hysteresis drive automatic tier changes and dynamic resolution. Rendering pauses while the tab is hidden.

The 120 Hz hull solver runs in a module worker. The render thread samples the active water field at the hull columns and transfers the heights and a compact state buffer to the worker. A render-side mirror supplies the camera and HUD. The solver falls back to the main thread if workers are unavailable or a ramp sampler has no serializable layout. The transfer path works without cross-origin isolation.

The modern post chain adds a 16³ colour grade LUT, screen-space sun shafts and a decaying lens-droplet mask after impacts on Medium and above. Rain uses camera-wrapped GPU streaks and nearby water ripples. High and Ultra can enable water-only screen-space reflections using a half-resolution, 12- or 16-step ray march. Misses retain the sky response. The post effects use the rendered scene and do not replace the legacy underwater shafts.

The modern water exposes absorption, depth, Fresnel, crest scattering and foam settings. Wind-aligned glitter widens with distance. Spray size and density reach the particle shader and emission code. The optional boat and Basis decoder load only on demand.

Startup regression fixes give the legacy display target a registered sRGB color space and normalize the modern sun tint by its RGB components. Offline tests cover both paths.

## Quality settings

| Modern tier | WebGPU FFTs | FFT size | Shadow map | SSR steps | SMAA | Foam / spray slots | Rain streaks | DPR cap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 1 | 64² | Off | Off | Off | 300 / 32 | 0 | 1.0 |
| Medium | 2 | 64² | 512² | Off | Off | 700 / 96 | 1,000 | 1.25 |
| High | 3 | 128² | 1024² | 12 | On | 1,200 / 192 | 3,000 | 1.5 |
| Ultra | 4 | 128² | 2048² | 16 | On | 1,800 / 256 | 4,800 | 1.5 |

The WebGL2 fallback uses 16 Gerstner waves at every tier. Its foam pool is capped at 900 slots, including on High and Ultra. Both modern renderers request hardware antialiasing. The scene uses one directional shadow map, and the projected procedural sky uses three noise octaves at every tier. Both crew members remain visible at all tiers. Rain intensity scales the streak count below the listed maximums. The compatibility `max` tier uses the Ultra particle settings with three 128² FFT cascades.

## Verification

Run `npm test`, `npm run typecheck` and `npm run build` for offline checks. The shader tests parse the WGSL and exercise the butterfly transform in a CPU interpreter. These checks do not establish browser shader execution or GPU performance.

The CPU-only `npm run bench:physics` benchmark on Node v26.15.0 measured 600 warmed 60 Hz ticks. Calm water and hull took 0.007 ms at p50 and 0.019 ms at p95. The 16-wave Gerstner sampler and hull took 0.030 ms at p50 and 0.040 ms at p95. The three-cascade spectral sampler and hull took 0.120 ms at p50 and 0.171 ms at p95. Results vary by machine and run. These measurements exclude browser rendering, GPU work and worker messaging.

A saved browser permission or managed policy blocked access to the local origin during this work. No Midday or Sunset screenshots, visual comparison or hardware FPS/frame-time report could be obtained. The supplied attachment described two reference images without including image files. The 60 FPS target, draw-call target and total CPU/GPU memory budget remain unverified.

## Tradeoffs and remaining limits

- The modern sky uses projected noise and a sky environment, with one directional shadow map. It has no temporal cloud reprojection or cascaded shadow maps.
- Underwater shafts and diagnostic probe overlays remain available in the legacy renderer. Their controls are disabled on the modern paths. The modern sun shafts are a separate screen-space approximation.
- Modern SSR can only reflect visible on-screen objects. The modern water uses a sky-color approximation for misses and does not implement the legacy scene refraction pass. Modern post uses bloom, grading, flare, grain, vignette, lens droplets and speed-edge blur.
- Procedural assets avoid a mandatory large model or sky download. The optional Mint GLB loads on demand. Its meshopt and KTX2 output is 2,206,484 bytes, compared with the 1,819,016-byte source. The extra transfer size buys GPU-compressed texture formats when supported. Run `npm run assets:boat` to reproduce the output from `assets-source/`. The script checks that the compressed file decodes. The Three.js Basis transcoder loads lazily with the boat.
- The build publishes only the licensed files on the allowlist in `vite.config.mjs`. Unverified legacy JPG and OGG files remain available in development and are excluded from the static build.
- Shader warmup covers the active startup scene. New quality settings, the optional GLB and driver compilation may still cause a hitch.

Tune wave parameters through F3 and `src/fft/core/params.ts`, frame scaling in `src/fft/app/performance.ts`, particle budgets and the modern surface and sky in `src/cinematic/scene.js`. Tune SSR in `src/cinematic/reflections.js` and the grade in `src/fft/render/gradeLut.ts`. Select `?renderer=legacy` to compare the original renderer.

The offline suite also generates WGSL and GLSL for the modern water, particles, post chain, rain and SSR. Typechecking and the production build pass. Vite reports large chunks, and live GPU compilation, visual verification and frame-time measurement remain open.
