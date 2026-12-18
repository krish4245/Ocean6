# Credits and licenses

The complete [dependency inventory](docs/dependency-licenses.md) is generated from the lockfile. The [asset inventory](docs/asset-licenses.md) records sources, licenses and gaps in the existing assets' provenance.

## Code

The FFT/JONSWAP ocean renderer, GPU simulation, hull buoyancy, wake, spray, lighting, island terrain, and palm placement are adapted from [clean-room-fft-ocean](https://github.com/booherbg/clean-room-fft-ocean) by Blaine Booher, under the MIT License. The full license is included in [OCEAN_ENGINE_LICENSE.txt](OCEAN_ENGINE_LICENSE.txt).

## Models

| Asset | Source | License |
| --- | --- | --- |
| `public/assets/speedboat.glb` | [Innerscene original 23 ft bowrider](https://www.innerscene.com/tools/library/3d-parts/speedboat-436b0fd0) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `public/assets/models/palm-*.glb` | [Kenney Nature Kit](https://kenney.nl/assets/nature-kit) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `public/assets/models/galleon.glb` | [Pirate Ship](https://opengameart.org/content/pirate-ship-0), Daniel Quevedo | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `public/assets/center-console-fishing-boat.glb` | [Mint Center Console Fishing Boat](https://mint.gg/free-3d-models/center-console-fishing-boat) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `public/models/tall-coconut-palm.glb` | [3D Assets coconut palm](https://3dassets.dev/assets/tropical-island-ecology-coconut-palm-tall-7b181376) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

The speedboat is a generic model, not a GTA VI asset. Rockstar's public GTA VI media provides screenshots and artwork, not a downloadable model for reuse. No Rockstar model or game files are included.

The ocean engine also includes Kenney palms and the galleon model listed above; their source and modification notes are in [public/assets/LICENSES.md](public/assets/LICENSES.md). Three.js is MIT-licensed. React and React DOM are MIT-licensed.
