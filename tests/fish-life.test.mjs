import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

test('fish renderer pools instances, respects tiers and emits jump splashes', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { FishLife } = await server.ssrLoadModule('/src/cinematic/fishLife.js');
    const life = new FishLife('high', { workerLayout: [{ x: 0, z: -92 }] });
    const boat = { position: new THREE.Vector3(), heading: 0, speed: 0 };
    const water = { heightAt: () => 0 };
    const ocean = { sun: { value: new THREE.Vector3(0, 1, 0) },
      refraction: { absorption: { value: new THREE.Vector3(0.28, 0.09, 0.055) } } };
    // Supply the same buffers as the asynchronous GLB loader without a browser.
    for (let i = 0; i < 3; i++) {
      const geometry = new THREE.PlaneGeometry(1, 1);
      const a = new THREE.InstancedBufferAttribute(new Float32Array(1400 * 4), 4);
      const b = new THREE.InstancedBufferAttribute(new Float32Array(1400 * 4), 4);
      const mesh = new THREE.InstancedMesh(geometry, life.material, 1400);
      mesh.userData.a = a; mesh.userData.b = b; life.meshes.push(mesh);
    }
    try {
      life.update(1 / 60, 1, boat, water, ocean, 'high', 16.7);
      const stats = life.stats();
      assert.ok(stats.count > 0 && stats.count <= 700);
      assert.ok(stats.drawCalls > 0 && stats.drawCalls <= 3);
      assert.ok(stats.focus);
      assert.ok(life.triggerJump());
      let splashes = 0, ripples = 0;
      life.consumeSplashes({ splash() { splashes++; } }, { splash() { ripples++; } });
      assert.equal(splashes, 1); assert.equal(ripples, 1);
      life.setEnabled(false);
      assert.equal(life.stats().count, 0);
      assert.equal(life.group.visible, false);
      life.setEnabled(true);
      life.update(1 / 60, 2, boat, water, ocean, 'low', 16.7);
      assert.ok(life.stats().count <= 40);
      assert.equal(life.triggerJump(), null);
      assert.equal(life.shafts.visible, false);
      assert.doesNotMatch(FishLife.prototype.update.toString(), /\bnew\s|\.map\(|\.filter\(|\.slice\(/);
    } finally { life.dispose(); }
  } finally { await server.close(); }
});
