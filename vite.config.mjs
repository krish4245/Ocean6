import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Keep legacy files available to the development server while publishing only
// assets with recorded licenses. Add new assets here after documenting them.
const licensedPublicAssets = [
  'assets/LICENSES.md',
  'assets/BASIS-APACHE-2.0.txt',
  'assets/BASIS-NOTICES.md',
  'assets/THIRD-PARTY-NOTICES.txt',
  'assets/center-console-fishing-boat.glb',
  'assets/reference-boat-lod0.glb',
  'assets/reference-boat-lod1.glb',
  'assets/reference-boat-lod2.glb',
  'assets/fish-life-high.glb',
  'assets/fish-life-low.glb',
  'assets/kloppenheim_05_puresky_2k.hdr',
  'assets/realistic-sky.webp',
  'assets/realistic-water-detail.png',
  'assets/speedboat.glb',
  'assets/models/galleon.glb',
  'assets/models/palm-bend.glb',
  'assets/models/palm-short.glb',
  'assets/models/palm-tall.glb',
  'models/tall-coconut-palm.glb',
];

function publishLicensedAssets() {
  let publicDir;
  return {
    name: 'publish-licensed-public-assets',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    async generateBundle() {
      if (!publicDir) this.error('A public directory is required to publish licensed assets.');
      for (const fileName of licensedPublicAssets) {
        const source = await readFile(resolve(publicDir, fileName));
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
  };
}

export default defineConfig({
  build: { copyPublicDir: false },
  plugins: [publishLicensedAssets()],
});
