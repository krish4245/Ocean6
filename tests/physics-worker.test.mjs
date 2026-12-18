import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

test('worker bridge matches the synchronous solver, including boosts and ramps', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  const originalWorker = globalThis.Worker;
  const originalMessage = globalThis.onmessage;
  const originalPost = globalThis.postMessage;
  let bridge;
  try {
    const { HullPhysics } = await server.ssrLoadModule('/src/fft/app/ship/hullPhysics.ts');
    const { BOAT_CONFIG } = await server.ssrLoadModule('/src/fft/app/ship/config.ts');
    const { compileRamps, sampleRamps } = await server.ssrLoadModule('/src/fft/app/rampSurface.ts');
    await server.ssrLoadModule('/src/fft/app/ship/physics.worker.ts');
    const { PhysicsBridge } = await server.ssrLoadModule('/src/fft/app/ship/physicsBridge.ts');

    // Exercise the real protocol with transferable buffers and asynchronous delivery.
    class LoopbackWorker {
      constructor() {
        this.closed = false;
        globalThis.postMessage = (message, transfer) => {
          const copy = structuredClone(message, { transfer });
          queueMicrotask(() => { if (!this.closed) this.onmessage?.({ data: copy }); });
        };
      }
      postMessage(message, transfer = []) {
        const copy = structuredClone(message, { transfer });
        queueMicrotask(() => { if (!this.closed) globalThis.onmessage({ data: copy }); });
      }
      terminate() { this.closed = true; }
    }
    globalThis.Worker = LoopbackWorker;
    const hull = new HullPhysics(BOAT_CONFIG), reference = new HullPhysics(BOAT_CONFIG);
    hull.reset(0, 0, -80);
    reference.reset(0, 0, -80);
    const layout = [{ x: 0, z: -92, yaw: 0, heightScale: 1 }];
    const compiled = compileRamps(layout);
    const ramps = { workerLayout: layout, sampleAt: (x, z, out) => sampleRamps(compiled, x, z, out) };
    const water = { heightAt: (x, z) => 0.12 * Math.sin(x * 0.2 + z * 0.1) };
    bridge = new PhysicsBridge(hull);
    for (let i = 0; i < 90; i++) {
      hull.throttle = reference.throttle = 1;
      hull.rudder = reference.rudder = 0.1;
      assert.equal(bridge.advance(1 / 60, water, ramps), true);
      reference.step(1 / 60, water, ramps);
      if (i === 10) {
        // A boost may arrive while the preceding packet is still in flight.
        bridge.impulse(0.3, -2);
        reference.body.velocity.x += 0.3;
        reference.body.velocity.z -= 2;
      }
      await bridge.flush();
      const a = new Float64Array(hull.stateSize), b = new Float64Array(reference.stateSize);
      hull.writeState(a); reference.writeState(b);
      // Pending boosts have already been applied to the render mirror.
      for (let j = 0; j < a.length; j++) assert.ok(Math.abs(a[j] - b[j]) < 1e-8, 'state column ' + j);
    }
    // Reset while an old step is queued. Its late reply must be ignored.
    bridge.advance(1 / 60, water, ramps);
    hull.reset(10, 2, 30, 0.5);
    bridge.reset(hull);
    await bridge.flush();
    assert.equal(hull.body.position.x, 10);
    assert.equal(hull.body.position.z, 30);
    assert.equal(bridge.advance(1 / 60, water, { sampleAt: () => false }), false);
  } finally {
    bridge?.disable();
    globalThis.Worker = originalWorker;
    globalThis.onmessage = originalMessage;
    globalThis.postMessage = originalPost;
    await server.close();
  }
});
