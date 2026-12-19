import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

test('surface fins and jumping fish are visible from the chase view at every tier', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { SurfaceWildlife } = await server.ssrLoadModule('/src/fft/app/fx/surfaceWildlife.ts');
    const { FishBehavior } = await server.ssrLoadModule('/src/cinematic/fishBehavior.ts');
    const { DEFAULT_RAMP_LAYOUT } = await server.ssrLoadModule('/src/fft/app/rampSurface.ts');
    const boat = { position: new THREE.Vector3(), heading: 0, speed: 0 };
    const water = { heightAt: () => 0 };
    const camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.5, 40000);
    camera.position.set(0, 3.6, 11.5);
    camera.lookAt(0, 1.15, -3.5);
    camera.updateMatrixWorld();
    const point = new THREE.Vector3(), matrix = new THREE.Matrix4();
    for (const tier of ['low', 'medium', 'high', 'ultra']) {
      const wildlife = new SurfaceWildlife({ workerLayout: DEFAULT_RAMP_LAYOUT });
      try {
        wildlife.update(1 / 60, boat, water, tier);
        const fins = wildlife.group.getObjectByName('Shark fins');
        const fish = wildlife.group.getObjectByName('Jumping fish');
        const rings = wildlife.group.getObjectByName('Splash rings');
        assert.equal(fins.count, tier === 'low' ? 2 : 3);
        assert.ok(fish.count >= 6, 'surface schools appear immediately');
        let visibleFish = 0;
        for (let i = 0; i < fish.count; i++) {
          fish.getMatrixAt(i, matrix);
          point.setFromMatrixPosition(matrix).project(camera);
          if (Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && point.z < 1) visibleFish++;
        }
        assert.ok(visibleFish >= 6, tier);
        let visibleFins = 0;
        for (let i = 0; i < fins.count; i++) {
          fins.getMatrixAt(i, matrix);
          point.set(0, 0.9, 0.5).applyMatrix4(matrix).project(camera);
          if (Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && point.z < 1) visibleFins++;
        }
        assert.ok(visibleFins >= 2, tier);
        assert.equal(wildlife.requestJump(), true);
        let highest = 0, sawSplash = false;
        for (let frame = 0; frame < 120; frame++) {
          wildlife.update(1 / 60, boat, water, tier);
          if (rings.count) sawSplash = true;
          for (let i = 0; i < fish.count; i++) {
            fish.getMatrixAt(i, matrix);
            point.setFromMatrixPosition(matrix);
            highest = Math.max(highest, point.y);
          }
        }
        assert.ok(highest > 1, tier);
        assert.ok(sawSplash, tier);
        wildlife.setEnabled(false);
        assert.equal(wildlife.requestJump(), false);
        wildlife.update(1 / 60, boat, water, tier);
        assert.equal(wildlife.group.visible, false);
      } finally { wildlife.dispose(); }
    }

    const schools = new FishBehavior(23);
    schools.update(1 / 60, 0, 0, 0, 0, 0, water);
    let shallowInView = 0;
    for (let i = 0; i < schools.count; i++) {
      if (schools.depth[i] > 1.7) continue;
      point.fromArray(schools.positions, i * 3).project(camera);
      if (Math.abs(point.x) < 0.9 && Math.abs(point.y) < 0.9 && point.z < 1) shallowInView++;
    }
    assert.ok(shallowInView >= 30, 'near surface schools start in the chase view');
  } finally { await server.close(); }
});
