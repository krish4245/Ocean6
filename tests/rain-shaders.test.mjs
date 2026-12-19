import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three/webgpu';
import { createServer } from 'vite';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';

function rendererFor(Builder) {
  return {
    contextNode: { isContextNode: true, getFlowContextData: () => ({}) },
    library: { fromMaterial: m => m },
    backend: { capabilities: { getUniformBufferLimit: () => 65536 },
      utils: { getTextureSampleData: () => ({ primarySamples: 1 }) }, gl: { getExtension: () => null } },
    lighting: { enabled: false }, shadowMap: { enabled: false }, debug: { diagnostics: { keywords: false } },
    getRenderTarget: () => null, getMRT: () => null, hasFeature: () => false, hasCompatibility: () => true,
    outputColorSpace: THREE.SRGBColorSpace,
    coordinateSystem: Builder === THREE.WGSLNodeBuilder ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem,
  };
}

test('pooled rain responds to weather and quality and generates both shader languages', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { GpuRain } = await server.ssrLoadModule('/src/cinematic/rain.js');
    const rain = new GpuRain();
    const camera = new THREE.PerspectiveCamera();
    try {
      camera.position.y = 3;
      rain.update(camera, 1, { rainEnabled: false, rain: 1 }, 'ultra');
      assert.equal(rain.mesh.visible, false);
      rain.update(camera, 2, { rainEnabled: true, rain: 1 }, 'low');
      assert.equal(rain.mesh.geometry.instanceCount, 250);
      rain.update(camera, 3, { rainEnabled: true, rain: 1 }, 'ultra');
      assert.equal(rain.mesh.visible, true);
      assert.equal(rain.mesh.geometry.instanceCount, 4800);
      rain.update(camera, 4, { rainEnabled: true, rain: 0.25 }, 'medium');
      assert.ok(rain.mesh.geometry.instanceCount > 0 && rain.mesh.geometry.instanceCount < 1000);
      camera.position.y = -1;
      rain.update(camera, 5, { rainEnabled: true, rain: 1 }, 'high');
      assert.equal(rain.mesh.visible, false);
      for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
        const builder = new Builder(rain.mesh, rendererFor(Builder));
        builder.scene = new THREE.Scene();
        builder.camera = camera;
        builder.build();
        assert.ok(builder.vertexShader?.length > 100);
        assert.ok(builder.fragmentShader?.length > 100);
        if (Builder === THREE.WGSLNodeBuilder) {
          assert.equal(new WgslReflect(builder.vertexShader).entry.vertex.length, 1);
          assert.equal(new WgslReflect(builder.fragmentShader).entry.fragment.length, 1);
        }
      }
    } finally {
      rain.dispose();
    }
  } finally {
    await server.close();
  }
});
