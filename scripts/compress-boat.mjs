import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { ktx2 } from 'ktx2-encoder/gltf-transform';
import sharp from 'sharp';

// Rebuild the optional, lazily loaded CC0 boat from its preserved source.
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});
const source = new URL('../assets-source/center-console-fishing-boat.glb', import.meta.url);
const output = new URL('../public/assets/center-console-fishing-boat.glb', import.meta.url);
const document = await io.read(fileURLToPath(source));
await document.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
const imageDecoder = async buffer => {
  const { data, info } = await sharp(buffer)
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
// Preserve linear data in the normal and packed roughness/metalness maps.
await document.transform(
  ktx2({ pattern: /^diffuse$/, imageDecoder, isUASTC: false, qualityLevel: 200,
    isPerceptual: true, isSetKTX2SRGBTransferFunc: true, generateMipmap: true }),
  ktx2({ pattern: /^normal$/, imageDecoder, isUASTC: true, isNormalMap: true,
    isPerceptual: false, isSetKTX2SRGBTransferFunc: false, needSupercompression: true, generateMipmap: true }),
  ktx2({ pattern: /^orm$/, imageDecoder, isUASTC: true,
    isPerceptual: false, isSetKTX2SRGBTransferFunc: false, needSupercompression: true, generateMipmap: true }),
);
if (document.getRoot().listTextures().some(texture => texture.getMimeType() !== 'image/ktx2')) {
  throw new Error('A boat texture was not encoded as KTX2');
}
const compressed = await io.writeBinary(document);
// Verify that the encoded file can be decoded before publishing it.
const decoded = await io.readBinary(compressed);
if (!decoded.getRoot().listMeshes().length) throw new Error('Encoded boat has no meshes');
await writeFile(output, compressed);
console.log('Wrote ' + compressed.byteLength + ' bytes to ' + output.pathname);
