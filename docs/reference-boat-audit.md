# Boat asset audit

File: reference-boat.glb

| Metric | Value |
| --- | --- |
| File bytes | 663848 |
| Triangles on screen | 19089 |
| Vertices across nodes | 19736 |
| Unique meshes / primitives | 6 / 6 |
| Material count | 3 |
| Mesh primitive draws before instancing | 8 |
| Texture count | 1 |
| Bounds size in glTF metres | 2.625 × 2.212 × 8.627 |
| Bounds minimum / maximum | -1.312, -0.662, -3.917 / 1.312, 1.55, 4.71 |
| Textures | reference-boat-palette image/png 352 × 16 |

| Node | Triangles | Pivot in glTF space | Attributes |
| --- | ---: | --- | --- |
| Engine_L | 1460 | -0.64, 0.43, 3.83 | NORMAL, POSITION, TEXCOORD_0 |
| Engine_R | 1460 | 0.64, 0.43, 3.83 | NORMAL, POSITION, TEXCOORD_0 |
| Prop_L | 1440 | -0.64, -0.48, 4.53 | NORMAL, POSITION, TEXCOORD_0 |
| Prop_R | 1440 | 0.64, -0.48, 4.53 | NORMAL, POSITION, TEXCOORD_0 |
| Static_BoatGlass | 2 | 0, 0, 0 | NORMAL, POSITION, TEXCOORD_0 |
| Static_BoatMetal | 3784 | 0, 0, 0 | NORMAL, POSITION, TEXCOORD_0 |
| Static_BoatPaint | 8711 | 0, 0, 0 | NORMAL, POSITION, TEXCOORD_0 |
| Wheel | 792 | -0.2, 1.03, 0.31 | NORMAL, POSITION, TEXCOORD_0 |

Joint origins Engine_L (-0.64, 0.43, 3.83); Engine_R (0.64, 0.43, 3.83); Prop_L (-0.64, -0.48, 4.53); Prop_R (0.64, -0.48, 4.53); Wheel (-0.2, 1.03, 0.31).

The authored Blender source uses +Y forward and +Z up. Its glTF export uses -Z forward and +Y up. The waterline is Y=0 and static geometry is centred at the origin. Engine, propeller and wheel pivots are separate nodes. Orientation and real world scale are known from the authoring script.

The source is an original model made from the supplied reference images. The specified Meshy GLB was absent, so its topology and texture properties could not be audited. The authored atlas contains flat colours with no baked lighting. All geometry is already in metres.
