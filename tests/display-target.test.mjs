import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

test('legacy display targets use a registered output color space', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { createDisplayTarget } = await server.ssrLoadModule('/src/fft/render/displayTarget.ts');
    for (const samples of [0, 4]) {
      const target = createDisplayTarget(samples);
      assert.equal(target.isXRRenderTarget, true);
      assert.equal(target.texture.colorSpace, THREE.SRGBColorSpace);
      assert.equal(target.texture.internalFormat, 'RGBA8');
      assert.equal(target.samples, samples);
      // This is the conversion Three performs for XR-tagged render targets.
      assert.doesNotThrow(() => THREE.ColorManagement._getMatrix(
        new THREE.Matrix3(), THREE.ColorManagement.workingColorSpace, target.texture.colorSpace,
      ));
      target.dispose();
    }
  } finally {
    await server.close();
  }
});
