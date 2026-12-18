# Blue Hour

An open-water driving game: a detailed CC0 bowrider, an FFT/JONSWAP ocean, and one palm-lined island kept beyond a collision shoreline. The scene opens directly into the chase camera. There are no menus or HUD controls.

## Play

```sh
npm install
npm run dev
```

Use **W/S** to accelerate or reverse and **A/D** to steer. Build with `npm run build`; Vite writes the static app to `dist/`.

## Simulation

- The ocean uses the MIT-licensed [clean-room FFT Ocean](https://github.com/booherbg/clean-room-fft-ocean): cascaded GPU FFT/JONSWAP waves, reflections, sun response, crest foam, bow spray, and a boat wake.
- It keeps the detailed 64-segment water surface, screen-space reflections, foam, and spray in the two-cascade starting tier. Resolution scales down if frame times slip and recovers gradually when the browser has headroom; rendering is capped at 60 Hz.
- The boat and island use the same high-dynamic-range sky environment the water reflects. Spray droplets are simulated ballistically and stretched along their flight direction for finer, more natural splashes.
- The boat is the Innerscene Speedboat CC0 GLB: 7.66 m overall with a 6.96 m hull and 2.55 m beam. The measured hull dimensions set its buoyancy columns and motion, and its original PBR materials are retained.
- The boat samples the same simulated wave field for buoyancy, so the hull pitches and rolls with the waves. An offshore shoreline boundary prevents driving onto the island.
- The repository's authored WebGL2 renderer runs inside a small React shell. Direct Three.js is used for the ocean renderer and custom GPU passes.

The ocean is a real-time GPU wave simulation with a rigid-body boat model; it does not run a full computational-fluid-dynamics solver around the hull. A WebGL2-capable desktop GPU is recommended.

Asset licenses and attributions are in [CREDITS.md](CREDITS.md) and [public/assets/LICENSES.md](public/assets/LICENSES.md). The ocean engine's MIT license is in [OCEAN_ENGINE_LICENSE.txt](OCEAN_ENGINE_LICENSE.txt).
