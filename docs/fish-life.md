# Fish life

The modern WebGPU and WebGL2 paths use a bounded fish simulation around the boat. Schools start ahead of the chase camera, with some swimming close to the surface. Fish scatter near the boat and its wake, then return to their schools. The simulation uses the water height sampler and keeps its state in typed arrays.

All renderers also show surface schools, moving shark fins with wakes, and occasional groups of jumping fish with splashes. These encounters start near the boat's forward view and recur as the boat moves. On the original renderer, the water height outside the sampled area is approximated as zero.

The fish fade with depth. They are fully visible up to 2 m below the surface and disappear at 10 m. The modern water samples the opaque scene behind it, attenuates its color by the distance traveled through water and offsets the sample using the wave normal. Low quality omits the offset. See [fish assets](fish-assets.md) for the original models, atlas layout and license.

## Quality and controls

| Quality | Maximum fish | Species | Caustic layers |
| --- | ---: | ---: | ---: |
| Low | 40 | 2 | 0 |
| Medium | 250 | 3 | 1 |
| High | 700 | 5 | 2 |
| Ultra or Max | 1,400 | 6 | 2 |

Open the performance panel with F3 to view fish controls and statistics. Select **Make fish jump** to request a surface jump. Fish can also be switched on or off through `window.__app.setFishEnabled(enabled)` in the browser console. Use `window.__app.triggerSurfaceJump()` to request a surface jump. Surface jumps work on Low quality as well.

## Capture and measure

Start the game in one terminal with `npm run dev`. In a second terminal run `npm run capture`. The capture uses a visible Chrome window at 1920 × 1080, with High quality and the Midday and Sunset presets by default. It writes screenshots and `report.json` to `artifacts/fish-capture`.

Use `npm run capture -- --tiers=low,medium,high,ultra --channel=msedge` to compare quality tiers in Edge. To use Playwright's Chromium, install it with `npx playwright install chromium` and run `npm run capture -- --channel=chromium`. The script accepts `--url`, `--frames`, `--warmup`, `--speed-frames` and `--output` options in `--name=value` form.

The report compares fish on and off while stopped and at speed. It records frame, CPU and available GPU timings. GPU timestamp support depends on the browser and adapter. The timings cover the scene as a whole, so small differences can be noisy. Repeat the capture on the target laptop and check the reported adapter. The High targets are 0.5 ms added CPU, 0.8 ms added GPU and at most four fish draws. Visual quality and those timing targets require a GPU browser run.
