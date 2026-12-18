# Blue Hour

An open-water driving game with a CC0 bowrider, an FFT/JONSWAP ocean, ramps, collectible rings and nitro. The scene opens directly into the chase camera.

## Play

```sh
npm install
npm run dev
```

Use **W/S** to accelerate or reverse and **A/D** to steer. Build with `npm run build`; Vite writes the static app to `dist/`.

Use **C** to change the chase view, **Shift** for nitro and **F3** for performance settings. The panel includes quality and time-of-day presets. **G** toggles the automatic color cycle.

Run `npm test` and `npm run typecheck` for the Phase 0 checks. The [Phase 0 report](docs/phase-0.md) describes the active stack, quality profiles and verification limits.

## Simulation

- The ocean uses the MIT-licensed [clean-room FFT Ocean](https://github.com/booherbg/clean-room-fft-ocean): cascaded GPU FFT/JONSWAP waves, reflections, sun response, crest foam, bow spray, and a boat wake.
- The quality profiles range from one to four cascades. High and Ultra support foam, spray and optional screen-space reflections. Resolution scales down if frame times slip and recovers gradually when the browser has headroom. Rendering is capped at 60 Hz.
- The boat and island use the same high-dynamic-range sky environment the water reflects. Spray droplets are simulated ballistically and stretched along their flight direction for finer, more natural splashes.
- The boat is the Innerscene Speedboat CC0 GLB: 7.66 m overall with a 6.96 m hull and 2.55 m beam. The measured hull dimensions set its buoyancy columns and motion, and its original PBR materials are retained.
- The boat samples the same simulated wave field for buoyancy, so the hull pitches and rolls with the waves. An offshore shoreline boundary prevents driving onto the island.
- The repository's authored WebGL2 renderer runs inside a small React shell. Direct Three.js is used for the ocean renderer and custom GPU passes.

The ocean is a real-time GPU wave simulation with a rigid-body boat model; it does not run a full computational-fluid-dynamics solver around the hull. A WebGL2-capable desktop GPU is recommended.

Asset and dependency licenses are in [CREDITS.md](CREDITS.md), the [asset inventory](docs/asset-licenses.md) and the [dependency inventory](docs/dependency-licenses.md). The ocean engine's MIT license is in [OCEAN_ENGINE_LICENSE.txt](OCEAN_ENGINE_LICENSE.txt).
