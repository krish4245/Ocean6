import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
import { createServer } from 'vite';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';

function rendererFor(Builder, target = null, mrt = null) {
  return {
    contextNode: { isContextNode: true, getFlowContextData: () => ({}) },
    library: { fromMaterial: m => m },
    backend: { capabilities: { getUniformBufferLimit: () => 65536 },
      utils: { getTextureSampleData: () => ({ primarySamples: 1 }) }, gl: { getExtension: () => null } },
    lighting: { enabled: false }, shadowMap: { enabled: false }, debug: { diagnostics: { keywords: false } },
    getRenderTarget: () => target, getCanvasTarget: () => null, getMRT: () => mrt, getOutputBufferType: () => THREE.HalfFloatType,
    hasFeature: () => false, hasCompatibility: () => true,
    outputColorSpace: THREE.SRGBColorSpace,
    coordinateSystem: Builder === THREE.WGSLNodeBuilder ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem,
  };
}

function build(Builder, object, scene, camera, target = null, mrt = null) {
  const b = new Builder(object, rendererFor(Builder, target, mrt));
  b.scene = scene;
  b.camera = camera;
  b.build();
  assert.ok(b.vertexShader?.length > 100);
  assert.ok(b.fragmentShader?.length > 100);
  if (Builder === THREE.WGSLNodeBuilder) {
    assert.equal(new WgslReflect(b.fragmentShader).entry.fragment.length, 1);
  }
  return b.fragmentShader;
}

test('water-only SSR writes an MRT mask and generates both shader languages', async () => {
  const server = await createServer({
    configFile: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { WaterReflections } = await server.ssrLoadModule('/src/cinematic/reflections.js');
    const { CinematicOcean } = await server.ssrLoadModule('/src/cinematic/scene.js');
    const { GerstnerHeight } = await server.ssrLoadModule('/src/cinematic/gerstner.ts');
    const { DEFAULT_PARAMS } = await server.ssrLoadModule('/src/fft/core/params.ts');
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
    const height = new GerstnerHeight(DEFAULT_PARAMS.waves);
    const ocean = new CinematicOcean({ gerstner: height.gerstner, cascades: [] });
    const water = ocean.surface;
    const scenePass = pass(scene, camera);
    const effect = new WaterReflections(scenePass, water, camera, 'high');
    const composite = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.NodeMaterial());
    composite.material.fragmentNode = effect.composite(scenePass.getTextureNode('output'));
    try {
      assert.ok(scenePass.getMRT().has('waterNormal'));
      assert.ok(water.material.mrtNode.has('waterNormal'));
      assert.equal(effect.reflection.getResolutionScale(), 0.5);
      assert.equal(effect.reflection.renderTarget.depthBuffer, false);
      for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
        build(Builder, water, scene, camera, scenePass.renderTarget, scenePass.getMRT());
        build(Builder, ocean.sky, scene, camera, scenePass.renderTarget, scenePass.getMRT());
        // Building the composite initializes the half-resolution RTT material.
        build(Builder, composite, scene, camera);
        const shader = build(Builder, new THREE.Mesh(composite.geometry, effect.reflection._quadMesh.material), scene, camera);
        assert.match(shader, /i < 13/, 'High limits the march to 12 steps');
      }
      const replacement = new THREE.Mesh(water.geometry, new THREE.MeshStandardNodeMaterial());
      effect.setWater(replacement);
      assert.equal(water.material.mrtNode, null);
      assert.ok(replacement.material.mrtNode.has('waterNormal'));
      replacement.material.dispose();
    } finally {
      effect.dispose(); scenePass.dispose();
      ocean.dispose(); composite.geometry.dispose(); composite.material.dispose();
    }
  } finally {
    await server.close();
  }
});
