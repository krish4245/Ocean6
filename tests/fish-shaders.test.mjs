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
    getRenderTarget: () => null, getCanvasTarget: () => null, getMRT: () => null,
    hasFeature: () => false, hasCompatibility: () => true, outputColorSpace: THREE.SRGBColorSpace,
    coordinateSystem: Builder === THREE.WGSLNodeBuilder ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem,
  };
}

test('fish, seabed, shafts and splash ripples generate WGSL and GLSL', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { FishLife } = await server.ssrLoadModule('/src/cinematic/fishLife.js');
    const { GpuFoamTrail } = await server.ssrLoadModule('/src/cinematic/scene.js');
    const fish = new FishLife('high', { workerLayout: [] });
    const foam = new GpuFoamTrail(2);
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute('aFishA', new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
    geometry.setAttribute('aFishB', new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
    const mesh = new THREE.InstancedMesh(geometry, fish.material, 1);
    try {
      for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
        for (const object of [mesh, fish.bed, fish.shafts, foam.ripples]) {
          const builder = new Builder(object, rendererFor(Builder));
          builder.scene = new THREE.Scene();
          builder.camera = new THREE.PerspectiveCamera();
          builder.build();
          assert.ok(builder.vertexShader?.length > 100);
          assert.ok(builder.fragmentShader?.length > 100);
          if (Builder === THREE.WGSLNodeBuilder) {
            assert.equal(new WgslReflect(builder.vertexShader).entry.vertex.length, 1);
            assert.equal(new WgslReflect(builder.fragmentShader).entry.fragment.length, 1);
          }
        }
      }
    } finally {
      mesh.dispose(); geometry.dispose(); fish.dispose(); foam.dispose();
    }
  } finally {
    await server.close();
  }
});
