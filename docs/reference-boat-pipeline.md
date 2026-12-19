# Reference boat pipeline

The supplied screenshots show a blue and orange center console with twin outboards. The requested `assets-source/meshy-boat.glb` was absent. I made an original approximation in Blender from the images. The editable source is `assets-source/reference-boat.blend` and the reproducible authoring script is `scripts/create-reference-boat.py`. The studio render is [here](reference-boat-preview.png). This is a visual approximation, not the original Meshy mesh.

The Blender scene uses metres, +Y forward and +Z up. The exported glTF uses −Z forward, +Y up and Y=0 at the design waterline. The hull is 7.6 m long, with the engines extending the full bounds to 8.627 m. The visual origin is at the waterline. Engine pivots are at glTF (±0.64, 0.43, 3.83), propeller pivots at (±0.64, −0.48, 4.53), and the wheel at (−0.20, 1.03, 0.31). The existing physics proxy remains 7.8 × 2.55 m with 0.58 m draft.

The [source audit](reference-boat-audit.md) records the geometry and node attributes. The source has normals and one UV set, no second UV set or tangents. The flat color atlas has no baked light or shadows. There is no normal map to pack, and the authored material uses constant roughness and metalness. Separate nodes retain the engine, propeller and wheel pivots. Intersecting decorative surfaces remain in the joined geometry; the pipeline removes degenerate triangles and unused data.

| Asset | Triangles including instances | Primitives before runtime instancing | Bytes |
| --- | ---: | ---: | ---: |
| Source | 19,089 | 8 | 663,848 |
| LOD0 | 18,705 | 8 | 194,032 |
| LOD1 | 12,153 | 8 | 156,852 |
| LOD2 | 2,301 | 8 | 26,732 |

The three runtime files total 377,616 bytes. The single 352 × 16 atlas uses ETC1S KTX2 with mipmaps. An uncompressed RGBA8 fallback with mipmaps is about 29.4 KiB. Geometry uses meshopt and mesh quantization. LOD2 permits simplification across normal seams to reach its budget. Quantized geometry is placed below separate joint nodes to preserve animation pivots. Runtime draw calls and GPU time require browser measurement.

To recreate the source, run Blender 5.3 in background mode with `--python scripts/create-reference-boat.py`. Run `npm run assets:reference` to build the three runtime files. Run `npm run inspect:boat -- --report` to refresh the source audit. Run `npm run inspect:boat -- path/to/file.glb` to inspect another asset.

The original Meshy model and its plan terms were unavailable. If that asset is supplied later, confirm its license and the applicable Meshy plan before publishing it.

## Runtime and capture

Press **B** or click the boat button to cycle Procedural, Bluefin and Mint. Bluefin remains optional until the hardware performance gates are measured. The render model is shifted −0.37068 m along Z to match the existing center of mass; its Y offset is 0 m and its scale is 1. The physics constants and probes are unchanged. The visual hull is 7.6 m long and 2.625 m wide versus the 7.8 × 2.55 m proxy. The visual keel reaches −0.662 m versus the proxy draft of 0.58 m. The **Buoyancy Probes** toggle shows the proxy and sample points.

The seated crew uses waterline coordinates (−0.48, 0.71, 1.16) and (0.48, 0.71, 1.16). Both figures share one separate draw and one shadow draw. The boat itself has six color draws and five shadow draws; boost adds one draw. The seat figures are static. LOD2 supplies the boat shadow geometry on every tier.

Start `npm run dev`, then run `npm run capture:boats` in another terminal. The script writes 600-frame comparisons and side-by-side screenshots to `artifacts/boat-capture`. Use `npm run capture:boats -- --channel=msedge` for Edge. For Playwright Chromium, install it with `npx playwright install chromium` and pass `--channel=chromium`. The GPU gates need a hardware browser with timestamp support; the script leaves unavailable gates unassessed. Scene timing differences are noisy, so repeat the capture on the target machine.
