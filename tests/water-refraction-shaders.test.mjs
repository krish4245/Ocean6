import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three/webgpu';
import { float, normalView } from 'three/tsl';
import { createServer } from 'vite';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';

function rendererFor(Builder) {
  return {
    contextNode: { isContextNode: true, getFlowContextData: () => ({}) },
    library: { fromMaterial: m => m },
    backend: { capabilities: { getUniformBufferLimit: () => 65536 },
      utils: { getTextureSampleData: () => ({ primarySamples: 1 }) }, gl: { getExtension: () => null } },
    lighting: { enabled: false }, shadowMap: { enabled: false }, debug: { diagnostics: { keywords: false } },
    getRenderTarget: () => null, getCanvasTarget: () => null, getMRT: () => null, hasFeature: () => false, hasCompatibility: () => true,
    outputColorSpace: THREE.SRGBColorSpace,
    coordinateSystem: Builder === THREE.WGSLNodeBuilder ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem,
  };
}

test('water refraction builds on both backends at all tiers', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { createWaterRefraction } = await server.ssrLoadModule('/src/cinematic/waterRefraction.js');
    for (const quality of ['low', 'medium', 'high', 'ultra']) {
      const refraction = createWaterRefraction(normalView, float(0.1), quality);
      refraction.setLook({
        color: { waterColor: '#075b70', depth: 32, absorptionCoefficients: [0.3, 0.1, 0.05] },
        fresnel: { refractionStrength: 0.14 },
      });
      assert.deepEqual(refraction.absorption.value.toArray(), [0.3, 0.1, 0.05]);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshStandardNodeMaterial());
      mesh.material.transparent = true;
      mesh.material.backdropNode = refraction.backdrop;
      for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
        const builder = new Builder(mesh, rendererFor(Builder));
        builder.scene = new THREE.Scene();
        builder.camera = new THREE.PerspectiveCamera();
        builder.build();
        assert.ok(builder.vertexShader?.length > 100);
        assert.ok(builder.fragmentShader?.length > 100);
        if (Builder === THREE.WGSLNodeBuilder) {
          assert.equal(new WgslReflect(builder.fragmentShader).entry.fragment.length, 1);
        }
      }
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  } finally {
    await server.close();
  }
});
