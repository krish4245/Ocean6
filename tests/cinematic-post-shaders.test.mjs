import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three/webgpu';
import { createServer } from 'vite';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';

test('post effects generate WGSL and GLSL at every quality tier', async () => {
  const image = globalThis.Image;
  // SMAA creates lookup images during graph construction.
  globalThis.Image = class {};
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { GpuPost } = await server.ssrLoadModule('/src/cinematic/post.js');
    for (const quality of ['low', 'medium', 'high', 'ultra']) {
      for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
        for (const ssr of quality === 'high' || quality === 'ultra' ? [false, true] : [false]) {
        const renderer = {
          contextNode: { isContextNode: true, getFlowContextData: () => ({}) },
          library: { fromMaterial: m => m, getToneMappingFunction: () => THREE.TSL.acesFilmicToneMapping },
          backend: { capabilities: { getUniformBufferLimit: () => 65536 },
            utils: { getTextureSampleData: () => ({ primarySamples: 1 }) }, gl: { getExtension: () => null } },
          lighting: { enabled: false }, shadowMap: { enabled: false }, debug: { diagnostics: { keywords: false } },
          getRenderTarget: () => null, getMRT: () => null, getOutputBufferType: () => THREE.HalfFloatType,
          hasFeature: () => false, hasCompatibility: () => true, outputColorSpace: THREE.SRGBColorSpace,
          toneMapping: THREE.ACESFilmicToneMapping,
          coordinateSystem: Builder === THREE.WGSLNodeBuilder ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem,
        };
        const water = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshStandardNodeMaterial());
        const post = new GpuPost(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), quality, water, ssr);
        try {
          assert.equal(Boolean(post.reflections), ssr);
          post.pipeline._update();
          const builder = new Builder(post.pipeline._quadMesh, renderer);
          builder.scene = new THREE.Scene();
          builder.camera = new THREE.Camera();
          builder.build();
          assert.ok(builder.vertexShader?.length > 100);
          assert.ok(builder.fragmentShader?.length > 100);
          if (Builder === THREE.WGSLNodeBuilder) {
            assert.equal(new WgslReflect(builder.fragmentShader).entry.fragment.length, 1);
          }
        } finally {
          post.dispose();
          assert.equal(water.material.mrtNode, null);
          water.geometry.dispose();
          water.material.dispose();
        }
        }
      }
    }
  } finally {
    globalThis.Image = image;
    await server.close();
  }
});
