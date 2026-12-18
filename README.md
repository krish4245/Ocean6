# Blue Hour

A browser speedboat game with an open ocean, stunt ramps, rings, nitro and a cinematic chase camera. The default scene opens at Midday.

## Run locally

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/). For a production build, run `npm run build` and serve `dist/` with `npm run preview`. On Vercel or Netlify, set the build command to `npm run build` and the output directory to `dist`. The game needs no backend.

## Controls

| Input | Action |
| --- | --- |
| W / S or up / down arrows | Throttle / reverse |
| A / D or left / right arrows | Steer |
| Space | Brake |
| Shift + throttle | Use nitro |
| C | Cycle chase, low cinematic and helm views |
| P | Pause and toggle photo mode |
| Mouse drag | Look around |
| Q / E in photo or fly mode | Descend / ascend |
| T | Switch between Midday and Golden Sunset |
| V | Cycle time-of-day and weather presets |
| B | Switch between the animated boat and the optional Mint GLB |
| M | Mute or unmute audio |
| F3 | Open or close the performance panel |
| 1 / 2 / 3 | Orbit / fly / boat mode |

In photo mode, use WASD to move and Shift to move faster. Audio starts after the first keyboard or pointer gesture.

## Rendering and quality

The app tries WebGPU first. If it is unavailable or initialization fails, it tries the WebGL2 Gerstner renderer, then the original WebGL2 FFT renderer. The original renderer requires floating-point render targets. Use `?renderer=webgl` to request the Gerstner path or `?renderer=legacy` to open the original renderer directly.

The WebGPU path uses spectral compute cascades and a camera-centered clipmap. The WebGL2 fallback uses 16 deterministic Gerstner waves and two scrolling detail-normal samples. Both modern paths use procedural sky clouds, a sky environment when supported, a detailed animated center-console, foam and spray, rain and cinematic post effects.

| Modern quality | WebGPU cascades and size | Directional shadow map | Extra SMAA | DPR cap |
| --- | --- | --- | --- | --- |
| Low | 1 × 64² | Off | Off | 1.0 |
| Medium | 2 × 64² | 512² | Off | 1.25 |
| High | 3 × 128² | 1024² | On | 1.5 |
| Ultra | 4 × 128² | 2048² | On | 1.5 |

The WebGL2 Gerstner path uses the same shadow, antialiasing and DPR settings without FFT cascades. The renderer also requests hardware antialiasing. The startup benchmark chooses a tier and dynamic resolution scales between 0.6 and 1.0. Select a tier in the performance panel to override automatic tier selection.

The modern paths use procedural clouds, GPU rain with water ripples, and one directional shadow map. High and Ultra support a water-only screen-space reflection pass. Underwater shafts and probe overlays remain available through the legacy renderer. The modern water uses a sky-color reflection approximation for misses, and its sky environment lights scene materials. Shader warmup is performed at startup, but first-use compilation after a settings change remains possible.

## Development

```sh
npm test
npm run typecheck
npm run build
npm run licenses
```

The main entry point is `src/main.jsx`. Modern rendering lives in `src/cinematic/`, while gameplay, the original renderer and shared simulation live in `src/fft/`. Tune boat constants in `src/fft/app/ship/config.ts` and quality budgets in `src/fft/app/performance.ts`.

The optional [Mint Center Console Fishing Boat](https://mint.gg/free-3d-models/center-console-fishing-boat) is bundled under CC0 and loaded on demand with B. Its meshopt-compressed GLB with embedded KTX2 textures is about 2.21 MB. Run `npm run assets:boat` to regenerate it from `assets-source/`. The default boat and audio are procedural. See [credits](CREDITS.md), [asset licenses](docs/asset-licenses.md) and [dependency licenses](docs/dependency-licenses.md).

The [Phase 5 report](docs/phase-5.md) records the verification limits. Live screenshots and hardware FPS were not verified because a saved browser permission blocked local browser access.
