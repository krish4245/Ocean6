# Fish assets

The fish are original procedural artwork generated for Ocean6. The geometry, color patterns and texture data are released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). No external fish assets are required.

The source file `assets-source/fish/species.json` contains three body shapes and six color patterns. The generator in `scripts/build-fish-assets.mjs` creates the geometry, color atlas and packed normal and roughness atlas, then encodes two GLBs with meshopt and KTX2. Run `npm run assets:fish` to rebuild them.

| File | Atlas dimensions | File size at generation |
| --- | --- | --- |
| `public/assets/fish-life-high.glb` | 1536 × 1024 | 396,284 bytes |
| `public/assets/fish-life-low.glb` | 768 × 512 | 150,704 bytes |

Each file contains three meshes with identity transforms. `FishStreamlined`, `FishReef` and `FishSlender` have 508 triangles each. The fish faces +X with +Y up, and the center of its one metre length is the origin. Each pair of species shares a shape. Species 0 and 1 are mackerel and blue runner, 2 and 3 are butterflyfish and sergeant major, and 4 and 5 are anchovy and silverside.

The glTF UV coordinates are local to a tile, from 0 to 1 with V=0 at the top of the image. Select the atlas tile with the species index. Tile column is `species % 3` and row is `floor(species / 3)`. The high atlas has 512-pixel tiles with 8-pixel edge gutters. The low atlas has 256-pixel tiles with 4-pixel edge gutters. The runtime remaps local UVs into the interior of each tile before sampling. Very small mip levels can blend neighboring tiles.

`FishSurface` has a base color map in sRGB and a linear normal map. The normal map stores tangent-space XYZ in RGB and roughness in alpha. Sample the alpha channel directly for roughness. The atlases include mipmaps. An uncompressed RGBA8 fallback for both high atlases occupies approximately 16 MiB with mipmaps, or approximately 4 MiB for low. GPU compressed storage depends on the browser's supported texture formats.

The generator creates procedural artwork from the specifications. It does not import arbitrary third-party GLB files. To use a different model, record its license and adapt its shape, UVs and materials to this layout.
