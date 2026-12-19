import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

function glb(bytes) {
  const length = bytes.readUInt32LE(12);
  return {
    json: JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')),
    binary: bytes.subarray(28 + length),
  };
}

test('the runtime loader finds each fish family and both atlases', async () => {
  const bytes = await readFile(new URL('../public/assets/fish-life-low.glb', import.meta.url));
  const oldSelf = globalThis.self;
  globalThis.self = globalThis;
  try {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    // The Basis transcoder is covered below. Supply its texture result here.
    loader.setKTX2Loader({ load(_url, loaded) {
      loaded(new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1));
    } });
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const { scene } = await loader.parseAsync(data, '');
    for (const name of ['FishStreamlined', 'FishReef', 'FishSlender']) {
      const fish = scene.getObjectByName(name);
      assert.ok(fish?.isMesh, name);
      assert.ok(fish.material.map && fish.material.normalMap, name);
      assert.ok(fish.geometry.getAttribute('position').count > 0);
      fish.geometry.dispose();
    }
  } finally {
    if (oldSelf === undefined) delete globalThis.self;
    else globalThis.self = oldSelf;
  }
});

test('fish meshes and textures meet their size and geometry budgets', async () => {
  await MeshoptDecoder.ready;
  for (const [tier, width, height, maxBytes] of [
    ['high', 1536, 1024, 1024 * 1024], ['low', 768, 512, 512 * 1024],
  ]) {
    const bytes = await readFile(new URL('../public/assets/fish-life-' + tier + '.glb', import.meta.url));
    const { json, binary } = glb(bytes);
    assert.ok(bytes.length < maxBytes);
    assert.deepEqual(json.nodes.map(n => n.name), ['FishStreamlined', 'FishReef', 'FishSlender']);
    assert.ok(json.nodes.every(n => !n.matrix && !n.translation && !n.rotation && !n.scale));
    assert.equal(json.materials.length, 1);
    assert.equal(json.materials[0].name, 'FishSurface');
    assert.ok(json.extensionsRequired.includes('EXT_meshopt_compression'));
    assert.ok(json.extensionsRequired.includes('KHR_texture_basisu'));
    assert.equal(json.meshes.length, 3);
    for (const mesh of json.meshes) {
      assert.equal(mesh.primitives.length, 1);
      const p = mesh.primitives[0], indices = json.accessors[p.indices];
      const position = json.accessors[p.attributes.POSITION];
      assert.ok(indices.count / 3 >= 450 && indices.count / 3 <= 550);
      assert.ok(Math.abs(position.min[0] + 0.5) < 0.001 && Math.abs(position.max[0] - 0.5) < 0.001);
      assert.ok(p.attributes.NORMAL !== undefined && p.attributes.TEXCOORD_0 !== undefined);
    }
    let decoded = 0;
    for (const view of json.bufferViews) {
      const ext = view.extensions?.EXT_meshopt_compression;
      if (!ext) continue;
      const start = ext.byteOffset ?? 0;
      MeshoptDecoder.decodeGltfBuffer(new Uint8Array(ext.count * ext.byteStride), ext.count, ext.byteStride,
        binary.subarray(start, start + ext.byteLength), ext.mode, ext.filter);
      decoded++;
    }
    assert.ok(decoded > 0);
    assert.equal(json.images.length, 2);
    assert.equal(json.images[1].name, 'FishNormalRoughness');
    // The KTX2 header stores pixel dimensions at offsets 20 and 24.
    for (const image of json.images) {
      const view = json.bufferViews[image.bufferView], start = view.byteOffset ?? 0;
      assert.equal(binary.readUInt32LE(start + 20), width);
      assert.equal(binary.readUInt32LE(start + 24), height);
    }
  }
});

test('fish normal atlas preserves roughness in its alpha channel', async () => {
  const path = fileURLToPath(new URL('../node_modules/three/examples/jsm/libs/basis/basis_transcoder.js', import.meta.url));
  const wrapper = await readFile(path, 'utf8');
  const factory = new Function('require', '__dirname', '__filename', wrapper + ';return BASIS;')(
    createRequire(import.meta.url), dirname(path), path,
  );
  const basis = await factory({ wasmBinary: await readFile(path.replace(/\.js$/, '.wasm')) });
  basis.initializeBasis();
  const bytes = await readFile(new URL('../public/assets/fish-life-low.glb', import.meta.url));
  const { json, binary } = glb(bytes);
  const image = json.images.find(i => i.name === 'FishNormalRoughness');
  const view = json.bufferViews[image.bufferView], start = view.byteOffset ?? 0;
  const file = new basis.KTX2File(new Uint8Array(binary.subarray(start, start + view.byteLength)));
  try {
    assert.ok(file.isValid() && file.startTranscoding());
    const rgba = new Uint8Array(file.getImageTranscodedSizeInBytes(0, 0, 0, 13));
    assert.ok(file.transcodeImage(rgba, 0, 0, 0, 13, 0, -1, -1));
    let min = 255, max = 0;
    for (let i = 3; i < rgba.length; i += 4) {
      min = Math.min(min, rgba[i]); max = Math.max(max, rgba[i]);
    }
    assert.ok(min >= 65 && min < 120 && max > min && max < 135, 'roughness alpha range ' + min + '–' + max);
  } finally {
    file.close();
    file.delete();
  }
});
