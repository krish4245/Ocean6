# Blue Hour

A browser speedboat simulator with a photographic open-ocean driving mode. The default mode opens in daylight with the Bluefin boat. Cinematic mode adds stunt ramps, rings, nitro and a chase camera.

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
| R | Switch realistic / cinematic driving |
| Shift + throttle | Use nitro in cinematic mode |
| C | Cycle chase, low cinematic and helm views |
| P | Pause and toggle photo mode |
| Mouse drag | Look around |
| Q / E in photo or fly mode | Descend / ascend |
| T | Switch between Midday and Golden Sunset |
| V | Cycle time-of-day and weather presets |
| B | Cycle the procedural, Bluefin and Mint boats |
| M | Mute or unmute audio |
| F3 | Open or close the performance panel |
| 1 / 2 / 3 | Orbit / fly / boat mode |

In photo mode, use WASD to move and Shift to move faster. Audio starts after the first keyboard or pointer gesture.

## Rendering and quality

The app tries WebGPU first. If it is unavailable or initialization fails, it tries the WebGL2 Gerstner renderer, then the original WebGL2 FFT renderer. The original renderer requires floating-point render targets. Use `?renderer=webgl` to request the Gerstner path or `?renderer=legacy` to open the original renderer directly.

Realistic mode is the default on both modern backends. It uses eight shared Gerstner waves, a photographic sky and two scrolling samples of a water-detail texture derived from an ocean photograph. Fresnel reflection, a sun glint and direct transparency keep the surface inexpensive. A sky environment lights the boat when supported. The mode caps DPR at 1, uses 512² shadows when enabled, and skips FFT compute, screen-space refraction and post-processing. The helm display shows speed in knots, heading and throttle. Use C to reach the first-person helm view. The photo sky is used near its captured sun elevation and cloud coverage. Other conditions use the procedural sky.

Press R or click the driving button to switch to cinematic mode. On WebGPU it uses spectral compute cascades and a camera-centered clipmap. On WebGL2 it uses 16 deterministic Gerstner waves. Cinematic mode adds the stunt features and optional post effects. Use `?style=cinematic` to start in that mode. The original `?renderer=legacy` fallback retains its own FFT renderer and does not include the new driving mode.

| Modern quality | WebGPU cascades and size | Directional shadow map | Extra SMAA | DPR cap |
| --- | --- | --- | --- | --- |
| Low | 1 × 64² | Off | Off | 1.0 |
| Medium | 2 × 64² | 512² | Off | 1.25 |
| High | 3 × 128² | 1024² | On | 1.5 |
| Ultra | 4 × 128² | 2048² | On | 1.5 |

The WebGL2 Gerstner path uses the same quality tiers without FFT cascades. Realistic mode starts with hardware antialiasing disabled. The startup benchmark chooses a tier and dynamic resolution scales between 0.6 and 1.0. Select a tier in the performance panel to override automatic tier selection.

The modern paths support GPU rain with water ripples and one directional shadow map. Cinematic High and Ultra support a water-only screen-space reflection pass. Shader warmup is performed at startup, but first-use compilation after a settings change remains possible. The realistic mode uses a simplified water body and has no screen-space refraction. Actual GPU cost depends on hardware and screen size.

## Development

```sh
npm test
npm run typecheck
npm run build
npm run licenses
```

The main entry point is `src/main.jsx`. Modern rendering lives in `src/cinematic/`, while gameplay, the original renderer and shared simulation live in `src/fft/`. Tune boat constants in `src/fft/app/ship/config.ts` and quality budgets in `src/fft/app/performance.ts`.

The optional [Mint Center Console Fishing Boat](https://mint.gg/free-3d-models/center-console-fishing-boat) is bundled under CC0 and loaded on demand with B. Its meshopt-compressed GLB with embedded KTX2 textures is about 2.21 MB. Run `npm run assets:boat` to regenerate it from `assets-source/`. The Bluefin boat is an original Blender model and audio is procedural. See [credits](CREDITS.md), [asset licenses](docs/asset-licenses.md) and [dependency licenses](docs/dependency-licenses.md).

Realistic mode uses the [Kloppenheim 05 Pure Sky](https://polyhaven.com/a/kloppenheim_05_puresky) panorama from Poly Haven and water detail derived from [Endless Blue Waters](https://commons.wikimedia.org/wiki/File:Endless_Blue_Waters_(Unsplash).jpg) by Kupono Kuwamura. Both are CC0. Run `npm run assets:realistic` to regenerate the runtime textures from the bundled sources.

The [Phase 5 report](docs/phase-5.md) records the verification limits. Live screenshots and hardware FPS were not verified because a saved browser permission blocked local browser access.
