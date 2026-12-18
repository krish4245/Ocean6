import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';
import { Matrix4 } from 'three';

test('particle anchors stay separate from instance transforms', async () => {
  // SSR loads the scene module only. It does not start a browser or renderer.
  const vite = await createServer({
    configFile: false,
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  try {
    const { GpuSmoke, GpuSpray, GpuFoamTrail, PARTICLE_BUDGETS } = await vite.ssrLoadModule('/src/cinematic/scene.js');
    const smoke = new GpuSmoke(), spray = new GpuSpray(2);
    const foam = new GpuFoamTrail(1800);
    try {
      spray.spawn(12, 3, -34, 1, 2, 3, 4, 0.8);
      spray.spawn(-7, 2, 9, 0, 0, 0, 5, 0.6);
      spray.spawn(8, 1, 6, 0, 1, 0, 6, 0.5);
      assert.deepEqual([...spray.spawnPosition.array], [8, 1, 6, -7, 2, 9]);
      assert.equal(spray.mesh.geometry.getAttribute('aSpawn'), spray.spawnPosition);
      const identity = new Matrix4();
      for (const mesh of [smoke.mesh, spray.mesh]) for (let i = 0; i < mesh.count; i++) {
        const matrix = new Matrix4();
        mesh.getMatrixAt(i, matrix);
        assert.deepEqual(matrix.elements, identity.elements);
      }
      const ship = { physics: { landingSequence: 0, airborne: false }, speed: 0 };
      foam.update(0, 0, ship, null, true, 'low');
      assert.equal(foam.mesh.count, PARTICLE_BUDGETS.low.foam);
      spray.update(0, 0, ship, null, true, 'low', { size: 2, density: 0 });
      assert.equal(spray.mesh.count, 2);
      assert.equal(spray.size.value, 2);
    } finally {
      smoke.dispose();
      spray.dispose();
      foam.dispose();
    }
  } finally {
    await vite.close();
  }
});
