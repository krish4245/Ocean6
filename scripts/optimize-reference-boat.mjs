import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { ktx2 } from 'ktx2-encoder/gltf-transform';
import sharp from 'sharp';

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
const source = fileURLToPath(new URL('../assets-source/reference-boat.glb', import.meta.url));
const imageDecoder = async buffer => {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
function removeDegenerates(primitive) {
  const indices = primitive.getIndices(), position = primitive.getAttribute('POSITION');
  if (!indices || !position || primitive.getMode() !== 4) return;
  const sourceIndices = indices.getArray(), kept = [];
  const a = [], b = [], c = [];
  for (let i = 0; i < sourceIndices.length; i += 3) {
    const x = sourceIndices[i], y = sourceIndices[i + 1], z = sourceIndices[i + 2];
    if (x === y || y === z || x === z) continue;
    position.getElement(x, a); position.getElement(y, b); position.getElement(z, c);
    const ux = b[0]-a[0], uy = b[1]-a[1], uz = b[2]-a[2];
    const vx = c[0]-a[0], vy = c[1]-a[1], vz = c[2]-a[2];
    if ((uy*vz-uz*vy)**2 + (uz*vx-ux*vz)**2 + (ux*vy-uy*vx)**2 < 1e-16) continue;
    kept.push(x, y, z);
  }
  indices.setArray(new sourceIndices.constructor(kept));
}
function count(doc) {
  let triangles = 0, draws = 0;
  for (const node of doc.getRoot().listNodes()) for (const p of node.getMesh()?.listPrimitives() ?? []) {
    draws++;
    if (p.getMode() === 4) triangles += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  }
  return { triangles, draws };
}
const tiers = [
  { level: 0, ratio: 1, error: 0, budget: 40000 },
  { level: 1, ratio: 0.65, error: 0.04, budget: 15000 },
  { level: 2, ratio: 0.14, error: 0.20, budget: 4000 },
];
// The distant LOD may cross hard normal seams. It still uses the original
// vertices, including their colour atlas coordinates.
const distantSimplifier = { ...MeshoptSimplifier,
  simplify: (indices, positions, stride, target, error) =>
    MeshoptSimplifier.simplifySloppy(indices, positions, stride, null, target, error),
};
for (const tier of tiers) {
  const doc = await io.read(source);
  // Quantization may move a mesh's origin to its bounds. Keep the authored
  // joint on a parent so the engine, propeller and wheel pivots survive it.
  const root = doc.getRoot();
  for (const scene of root.listScenes()) {
    for (const node of [...scene.listChildren()]) {
      if (!/^(Engine_[LR]|Prop_[LR]|Wheel)$/.test(node.getName())) continue;
      const name = node.getName();
      const joint = doc.createNode(name).setTranslation(node.getTranslation())
        .setRotation(node.getRotation()).setScale(node.getScale());
      scene.removeChild(node);
      node.setName(name + '_Geometry').setTranslation([0, 0, 0])
        .setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
      joint.addChild(node);
      scene.addChild(joint);
    }
  }
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    for (const semantic of p.listSemantics()) {
      if (semantic.startsWith('COLOR_') || /^TEXCOORD_[1-9]/.test(semantic)) p.setAttribute(semantic, null);
    }
    removeDegenerates(p);
  }
  await doc.transform(weld(), dedup());
  if (tier.level) await doc.transform(simplify({ simplifier: tier.level === 2 ? distantSimplifier : MeshoptSimplifier,
    ratio: tier.ratio, error: tier.error }));
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await doc.transform(ktx2({ pattern: /reference-boat-palette/, imageDecoder, isUASTC: false,
    qualityLevel: 255, isPerceptual: true, isSetKTX2SRGBTransferFunc: true, generateMipmap: true }));
  if (doc.getRoot().listTextures().some(t => t.getMimeType() !== 'image/ktx2')) throw new Error('Atlas encoding failed');
  const bytes = await io.writeBinary(doc);
  const verified = await io.readBinary(bytes);
  const stats = count(verified);
  if (stats.triangles > tier.budget) throw new Error('LOD' + tier.level + ' exceeds triangle budget: ' + stats.triangles);
  const output = new URL('../public/assets/reference-boat-lod' + tier.level + '.glb', import.meta.url);
  await writeFile(output, bytes);
  console.log('LOD' + tier.level, stats, bytes.byteLength + ' bytes');
}
