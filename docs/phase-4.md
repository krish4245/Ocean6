# Phase 4 · Camera, atmosphere and audio

The chase camera uses a critically damped spring with speed-based framing and impact shake. C cycles chase, low cinematic and helm views. P pauses simulation and hides the HUD for free-camera photography. WASD moves the photo camera, Q/E changes height, mouse drag looks around and Shift moves faster.

Distant procedural islands, instanced buildings and a small vessel with a drifting smoke plume provide horizon silhouettes. A display-space 16³ grade LUT, half-resolution highlight bloom and low-sun shafts, sun flare, vignette, grain, edge colour separation, nitro blur and short-lived splash marks are applied in the cinematic pass. High and above use SMAA. Audio is synthesized with Web Audio after the first gesture, including engine, water, wind, nitro, impact, gull and collection sounds. The old undocumented audio clips are no longer loaded.

Tune the camera spring in `cameras.ts`, the island layout in `fx/coast.ts`, and the grade and effects in `render/cinematicPost.ts`. The post pass uses the same display-ready render-target technique as the existing underwater shafts. It adds render-target bandwidth and is not a measured performance guarantee.

Typecheck, 10 offline tests and the production build pass. Visual comparison and GPU timing remain unavailable under the saved browser permission block. Phase 5 addresses renderer selection, budgets and verification.
