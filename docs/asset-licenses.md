# Asset licenses

The default modern scene uses procedural geometry, textures and audio. The optional Mint boat loads when B is pressed. The legacy and inactive paths retain the other bundled files.

| File in `public/` | Source | License and use |
| --- | --- | --- |
| `assets/reference-boat-lod0.glb`, `reference-boat-lod1.glb`, `reference-boat-lod2.glb` | Original Blender model based on user supplied images | Authored for this project, optional boat. The images' underlying model rights are unconfirmed. |
| `assets/fish-life-high.glb`, `assets/fish-life-low.glb` | Original procedural fish generated from `assets-source/fish/species.json` | CC0 1.0 for the original geometry and textures generated for this project. No third-party fish models or textures are used. |
| `assets/center-console-fishing-boat.glb` | [Mint Center Console Fishing Boat](https://mint.gg/free-3d-models/center-console-fishing-boat) | CC0 1.0, optional boat |
| `assets/speedboat.glb` | [Innerscene Speedboat](https://www.innerscene.com/tools/library/3d-parts/speedboat-436b0fd0) | CC0 1.0, retained legacy asset |
| `assets/kloppenheim_05_puresky_2k.hdr` | [Poly Haven Kloppenheim 05](https://polyhaven.com/a/kloppenheim_05_puresky) | CC0 1.0, legacy sky |
| `assets/models/palm-bend.glb`, `palm-short.glb`, `palm-tall.glb` | [Kenney Nature Kit](https://kenney.nl/assets/nature-kit) | CC0 1.0, legacy vegetation |
| `assets/models/galleon.glb` | [Daniel Quevedo, Pirate Ship](https://opengameart.org/content/pirate-ship-0) | CC0 1.0, retained legacy asset |
| `models/tall-coconut-palm.glb` | [3D Assets Tall Coconut Palm](https://3dassets.dev/assets/tropical-island-ecology-coconut-palm-tall-7b181376) | CC0 1.0, inactive React scene |
| `assets/water-normals.jpg` | No source recorded | Unverified, inactive React scene |
| `audio/boat_engine.ogg`, `boat_rush.ogg`, `hull_slap.ogg`, `splash.ogg`, `wind.ogg` | No source recorded | Unverified, inactive React scene |

The unverified files are retained for the inactive React scene and remain accessible during development. The Vite build publishes the explicit licensed allowlist in `vite.config.mjs` and omits the unverified files. The inactive React scene needs documented replacements before it can use those files in a production deployment.

The Mint source model is preserved at `assets-source/center-console-fishing-boat.glb` outside the public directory. `npm run assets:boat` uses glTF Transform, meshoptimizer and the KTX2 encoder to produce the 2,206,484-byte runtime GLB from the 1,819,016-byte source. The runtime uses `EXT_meshopt_compression`, `KHR_mesh_quantization` and `KHR_texture_basisu`.

The embedded textures are capped at 1024 pixels per side. The diffuse texture uses ETC1S, and the normal and packed occlusion/roughness/metalness textures use UASTC with Zstandard compression. The KTX2 version is larger on disk than the JPEG source. The runtime loads the Three.js Basis transcoder on demand with the boat. Its Apache 2.0 license and notices are included in `public/assets/BASIS-APACHE-2.0.txt` and `public/assets/BASIS-NOTICES.md`.

CC0 1.0 is described in the [public-domain dedication](https://creativecommons.org/publicdomain/zero/1.0/). The adapted ocean engine is MIT-licensed. Its notice is in [OCEAN_ENGINE_LICENSE.txt](../OCEAN_ENGINE_LICENSE.txt). See [dependency licenses](dependency-licenses.md) for packages.

The original Meshy GLB was not supplied. If it is added later, confirm the applicable Meshy plan and asset license before publishing. The [reference boat pipeline](reference-boat-pipeline.md) describes the independently authored approximation.

The [fish asset pipeline](fish-assets.md) builds the fish geometry and both atlases from the project’s procedural specifications.
