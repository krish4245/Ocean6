# Phase 3 · Wake and splash

The existing GPU iWave field still supplies the Kelvin wake and hull collar. Its foam decay is now 12 seconds within the moving field. A fixed-size trail adds 10–20 second prop-wash and turn-dependent side foam. The vertex shader follows the FFT surface and animates landing droplets and mist from their birth state. A feathered bow sheet appears at planing speeds. Existing crest and bow spray remain available on higher tiers.

Tune pool size and emission in `src/fft/app/fx/foamTrail.ts`, sheet strength in `bowSheet.ts`, and field decay in `src/fft/gpu/wakePass.ts`. Trail particles use a bounded CPU spawn pool and GPU motion, while the existing spray uses a GPU simulation. The moving field can scroll out before its full decay time, so the world-space trail carries the longer tail.

Typecheck, 10 offline tests and the production build pass. Live splash appearance and frame cost remain unverified due to the browser permission block. Phase 4 covers the camera, atmosphere and sound.
