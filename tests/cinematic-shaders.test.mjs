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
    getRenderTarget: () => null, getCanvasTarget: () => null, getMRT: () => null, hasFeature: () => false, hasCompatibility: () => true,
    outputColorSpace: THREE.SRGBColorSpace,
    coordinateSystem: Builder === THREE.WGSLNodeBuilder ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem,
  };
}

test('Three generates both shader languages for the ocean and particles', async () => {
  // Generate shader source only. No renderer, browser or GPU is started.
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { CinematicOcean, GpuSmoke, GpuSpray, GpuFoamTrail } = await server.ssrLoadModule('/src/cinematic/scene.js');
    const { GerstnerHeight } = await server.ssrLoadModule('/src/cinematic/gerstner.ts');
    const { DEFAULT_PARAMS } = await server.ssrLoadModule('/src/fft/core/params.ts');
    const texture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    const waves = new GerstnerHeight(DEFAULT_PARAMS.waves);
    const analytic = new CinematicOcean({ gerstner: waves.gerstner, cascades: [] });
    const spectral = new CinematicOcean({ cascades: [
      { size: 32, displacement: texture, normals: [texture, texture], current: 0 },
      { size: 96, displacement: texture, normals: [texture, texture], current: 0 },
    ] });
    const smoke = new GpuSmoke(), spray = new GpuSpray(2), foam = new GpuFoamTrail(2);
    try {
      analytic.setLook(DEFAULT_PARAMS);
      spectral.setLook(DEFAULT_PARAMS);
      for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
        const renderer = rendererFor(Builder);
        for (const object of [analytic.surface, spectral.surface, analytic.sky, smoke.mesh, spray.mesh, foam.mesh]) {
          const builder = new Builder(object, renderer);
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
      // A failed WebGPU startup can recreate the scene on WebGL in the same
      // tab. This catches shader function caches that retain WGSL source.
      const replacement = new CinematicOcean({ gerstner: waves.gerstner, cascades: [] });
      try {
        replacement.setLook(DEFAULT_PARAMS);
        for (const object of [replacement.surface, replacement.sky]) {
          const builder = new THREE.GLSLNodeBuilder(object, rendererFor(THREE.GLSLNodeBuilder));
          builder.scene = new THREE.Scene();
          builder.camera = new THREE.PerspectiveCamera();
          builder.build();
          assert.ok(builder.vertexShader?.length > 100);
          assert.ok(builder.fragmentShader?.length > 100);
        }
      } finally {
        replacement.dispose();
      }
    } finally {
      analytic.dispose(); spectral.dispose(); smoke.dispose(); spray.dispose(); foam.dispose(); texture.dispose();
    }
  } finally {
    await server.close();
  }
});
