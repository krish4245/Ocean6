import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { createServer } from 'vite';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';

function jsonOf(bytes) {
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
}

// Exercise Three's real geometry loader without requiring a browser's KTX2 worker.
function withoutTextures(bytes) {
  const json = jsonOf(bytes);
  for (const material of json.materials) {
    if (material.pbrMetallicRoughness) delete material.pbrMetallicRoughness.baseColorTexture;
  }
  delete json.images; delete json.textures; delete json.samplers;
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    json[key] = json[key]?.filter(name => name !== 'KHR_texture_basisu');
  }
  const raw = Buffer.from(JSON.stringify(json));
  const padded = Buffer.alloc(Math.ceil(raw.length / 4) * 4, 0x20);
  raw.copy(padded);
  const tail = bytes.subarray(20 + bytes.readUInt32LE(12));
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + padded.length + tail.length, 8);
  header.writeUInt32LE(padded.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const glb = Buffer.concat([header, padded, tail]);
  return glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
}

test('reference LODs fit the geometry and download budgets and preserve joints', async () => {
  const limits = [40000, 15000, 4000];
  let totalBytes = 0;
  for (let lod = 0; lod < limits.length; lod++) {
    const bytes = await readFile(new URL('../public/assets/reference-boat-lod' + lod + '.glb', import.meta.url));
    const gltf = jsonOf(bytes);
    totalBytes += bytes.length;
    assert.ok(gltf.extensionsRequired.includes('EXT_meshopt_compression'));
    assert.ok(gltf.extensionsRequired.includes('KHR_texture_basisu'));
    assert.ok(gltf.extensionsUsed.includes('KHR_mesh_quantization'));
    assert.equal(gltf.materials.length, 3);
    for (const name of ['Engine_L', 'Engine_R', 'Prop_L', 'Prop_R', 'Wheel']) {
      assert.ok(gltf.nodes.some(n => n.name === name && n.children?.length), name);
    }
    let triangles = 0, draws = 0;
    for (const node of gltf.nodes) {
      if (node.mesh === undefined) continue;
      for (const primitive of gltf.meshes[node.mesh].primitives) {
        triangles += gltf.accessors[primitive.indices].count / 3;
        draws++;
      }
    }
    assert.ok(triangles <= limits[lod], 'LOD ' + lod + ': ' + triangles);
    // Two pairs are instanced at runtime.
    assert.ok(draws - 2 <= 6, 'LOD ' + lod + ': ' + draws);
    assert.ok(bytes.length <= 4 * 1024 * 1024);
  }
  assert.ok(totalBytes <= 6 * 1024 * 1024);
});

test('loaded joints batch and animate while switching skins preserves physics', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { buildReferenceRig, prepareReferenceShadow } = await server.ssrLoadModule('/src/fft/app/assets/referenceBoat.ts');
    const { dressReferenceBoat } = await server.ssrLoadModule('/src/fft/app/assets/shipMaterials.ts');
    const { selectBoatLod } = await server.ssrLoadModule('/src/fft/app/assets/boatSelection.ts');
    const { Ship } = await server.ssrLoadModule('/src/fft/app/ship/ship.ts');
    const { buildSeatedCrew } = await server.ssrLoadModule('/src/fft/app/assets/predatorBoat.ts');
    const { HullPhysics } = await server.ssrLoadModule('/src/fft/app/ship/hullPhysics.ts');
    const { BOAT_CONFIG, REFERENCE_BOAT_ANCHORS } = await server.ssrLoadModule('/src/fft/app/ship/config.ts');
    assert.deepEqual(BOAT_CONFIG, {
      length: 7.8, beam: 2.55, draft: 0.58, rho: 1000, damping: 0.7, cruise: 22,
      acceleration: 4.6, yawRate: 0.72, physicsHz: 120, maxFrameDelta: 0.05,
      slamThreshold: 3, slamStrength: 0.35, landingPenalty: 0.22,
    });
    assert.deepEqual(REFERENCE_BOAT_ANCHORS.seats, [[-0.48, 0.71, 1.16], [0.48, 0.71, 1.16]]);
    const crew = buildSeatedCrew(REFERENCE_BOAT_ANCHORS.seats);
    assert.ok(crew.material.vertexColors && crew.geometry.getAttribute('color'));
    crew.geometry.computeBoundingBox();
    assert.ok(crew.geometry.boundingBox.min.y > 0 && crew.geometry.boundingBox.max.y < 1.8);
    crew.geometry.dispose(); crew.material.dispose();
    assert.equal(selectBoatLod('high', 20, null), 0);
    assert.equal(selectBoatLod('high', 28, 0), 0);
    assert.equal(selectBoatLod('high', 31, 0), 1);
    assert.equal(selectBoatLod('medium', 100, 1), 2);
    assert.equal(selectBoatLod('medium', 75, 2), 2);
    assert.equal(selectBoatLod('low', 1, null), 2);

    const bytes = await readFile(new URL('../public/assets/reference-boat-lod0.glb', import.meta.url));
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const root = (await loader.parseAsync(withoutTextures(bytes), '')).scene;
    const shadow = root.clone(true);
    const dress = dressReferenceBoat(root, true, true);
    const rig = buildReferenceRig(root);
    buildReferenceRig(shadow);
    const shadowMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    prepareReferenceShadow(shadow, shadowMaterial);
    let draws = 0, shadowDraws = 0;
    root.traverse(o => { if (o.isMesh && o.visible) draws++; });
    shadow.traverse(o => { if (o.isMesh && o.visible) shadowDraws++; });
    assert.equal(draws, 6);
    assert.equal(shadowDraws, 5);
    const before = new THREE.Matrix4(), after = new THREE.Matrix4();
    rig.engineBatch.getMatrixAt(0, before);
    rig.update(0.1, 0.8, 1.25, 20);
    rig.engineBatch.getMatrixAt(0, after);
    assert.notDeepEqual(before.elements, after.elements);
    dress.setWaterLevel(0.4);
    assert.equal(shadow.getObjectByName('Outboards').geometry.drawRange.count, 0);

    const physics = new HullPhysics(BOAT_CONFIG);
    physics.reset(4, 1, 7, 0.3);
    physics.body.velocity.x = 3;
    const body = physics.body, samples = physics.samples, dims = physics.dims;
    const old = new THREE.Group(), ship = new THREE.Group();
    let disposed = false;
    Object.assign(ship, { physics, model: old, disposeModel: () => { disposed = true; }, sync() {} });
    ship.add(old);
    const next = new THREE.Group();
    Ship.prototype.setModel.call(ship, next, 'reference');
    assert.ok(disposed);
    assert.equal(ship.physics, physics);
    assert.equal(physics.body, body);
    assert.equal(physics.samples, samples);
    assert.equal(physics.dims, dims);
    assert.equal(physics.body.velocity.x, 3);
    assert.equal(next.position.z, -physics.originShiftZ);
  } finally {
    await server.close();
  }
});

test('wet boat paint generates shaders on both modern backends and patches legacy GLSL', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  try {
    const { dressReferenceBoat } = await server.ssrLoadModule('/src/fft/app/assets/shipMaterials.ts');
    for (const Builder of [GPU.WGSLNodeBuilder, GPU.GLSLNodeBuilder]) {
      const original = new THREE.MeshStandardMaterial(); original.name = 'BoatPaint';
      const geometry = new THREE.PlaneGeometry(1, 1), mesh = new THREE.Mesh(geometry, original);
      const dress = dressReferenceBoat(mesh, true, true);
      dress.setWaterLevel(0.3); dress.setLights(new THREE.Matrix4());
      const renderer = {
        contextNode: { isContextNode: true, getFlowContextData: () => ({}) }, library: { fromMaterial: m => m },
        backend: { capabilities: { getUniformBufferLimit: () => 65536 },
          utils: { getTextureSampleData: () => ({ primarySamples: 1 }) }, gl: { getExtension: () => null } },
        lighting: { enabled: false }, shadowMap: { enabled: false }, debug: { diagnostics: { keywords: false } },
        getRenderTarget: () => null, getCanvasTarget: () => null, getMRT: () => null,
        hasFeature: () => false, hasCompatibility: () => true, outputColorSpace: THREE.SRGBColorSpace,
        coordinateSystem: Builder === GPU.WGSLNodeBuilder ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem,
      };
      const builder = new Builder(mesh, renderer);
      builder.scene = new THREE.Scene(); builder.camera = new THREE.PerspectiveCamera(); builder.build();
      assert.ok(builder.vertexShader.length > 100 && builder.fragmentShader.length > 100);
      if (Builder === GPU.WGSLNodeBuilder) assert.equal(new WgslReflect(builder.fragmentShader).entry.fragment.length, 1);
      mesh.material.dispose(); geometry.dispose();
    }
    const original = new THREE.MeshStandardMaterial(); original.name = 'BoatPaint';
    const geometry = new THREE.PlaneGeometry(), mesh = new THREE.Mesh(geometry, original);
    dressReferenceBoat(mesh, false, false);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    mesh.material.onBeforeCompile(shader);
    assert.ok(shader.uniforms.uReferenceWater && shader.vertexShader.includes('vReferencePosition'));
    assert.ok(shader.fragmentShader.includes('uPortLight'));
    mesh.material.dispose(); geometry.dispose();
  } finally { await server.close(); }
});
