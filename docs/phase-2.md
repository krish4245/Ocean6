# Phase 2 · Boat and physics

The default boat is an authored, animated 7.8 m twin-outboard center-console with a lofted hull, PBR gelcoat, deck, windshield, helm, rails, cleats, rods, antenna and two crew. Static meshes are batched by material. The optional [Mint Center Console Fishing Boat](https://mint.gg/free-3d-models/center-console-fishing-boat) is bundled under CC0 1.0 and loads on demand with B. Its mesh is static, so the procedural boat has the animated controls and crew. B switches back.

The solver now runs on a fixed 120 Hz clock with render interpolation, 15 buoyancy samples, capped slamming, vectored stern thrust, and a landing speed penalty for nose-down impacts. The existing ramp, ring, scoring and nitro systems remain connected. Tune dimensions, cruise speed, acceleration, steering, damping, slam and landing values in `src/fft/app/ship/config.ts`.

Ten offline tests pass, including rest stability, fixed-step consistency and landing telemetry. Typecheck and build pass. Visual fit, shader compilation and live frame times remain unverified because local browser access is blocked. Phase 3 adds persistent foam and landing effects.
