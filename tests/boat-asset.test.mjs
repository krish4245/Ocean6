import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

test('the optional boat decodes with the same Meshopt decoder used by Three', async () => {
  const bytes = await readFile(new URL('../public/assets/center-console-fishing-boat.glb', import.meta.url));
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const binary = bytes.subarray(28 + jsonLength);
  assert.ok(gltf.extensionsRequired.includes('EXT_meshopt_compression'));
  assert.ok(gltf.extensionsRequired.includes('KHR_texture_basisu'));
  await MeshoptDecoder.ready;
  let decoded = 0;
  for (const view of gltf.bufferViews) {
    const ext = view.extensions?.EXT_meshopt_compression;
    if (!ext) continue;
    const offset = ext.byteOffset ?? 0;
    const compressed = binary.subarray(offset, offset + ext.byteLength);
    MeshoptDecoder.decodeGltfBuffer(new Uint8Array(ext.count * ext.byteStride),
      ext.count, ext.byteStride, compressed, ext.mode, ext.filter);
    decoded++;
  }
  assert.ok(decoded > 0);
});

test('Three’s Basis transcoder reads the boat’s KTX2 mipmaps', async () => {
  const path = fileURLToPath(new URL('../node_modules/three/examples/jsm/libs/basis/basis_transcoder.js', import.meta.url));
  const wrapper = await readFile(path, 'utf8');
  const factory = new Function('require', '__dirname', '__filename', wrapper + ';return BASIS;')(
    createRequire(import.meta.url), dirname(path), path,
  );
  const basis = await factory({ wasmBinary: await readFile(path.replace(/\.js$/, '.wasm')) });
  basis.initializeBasis();
  const bytes = await readFile(new URL('../public/assets/center-console-fishing-boat.glb', import.meta.url));
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const binary = bytes.subarray(28 + jsonLength);
  assert.equal(gltf.images.length, 3);
  for (const image of gltf.images) {
    assert.equal(image.mimeType, 'image/ktx2');
    const view = gltf.bufferViews[image.bufferView];
    const offset = view.byteOffset ?? 0;
    const file = new basis.KTX2File(new Uint8Array(binary.subarray(offset, offset + view.byteLength)));
    try {
      assert.ok(file.isValid());
      assert.ok(file.startTranscoding());
      assert.ok(file.getWidth() <= 1024 && file.getLevels() > 1);
      // BC7 and uncompressed RGBA are the GPU and compatibility paths.
      for (const format of [7, 13]) {
        const size = file.getImageTranscodedSizeInBytes(0, 0, 0, format);
        assert.ok(size > 0);
        assert.ok(file.transcodeImage(new Uint8Array(size), 0, 0, 0, format, 0, -1, -1));
      }
    } finally {
      file.close();
      file.delete();
    }
  }
});
