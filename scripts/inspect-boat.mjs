import { stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { Box3, Matrix4, Vector3 } from 'three';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const file = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) || 'assets-source/reference-boat.glb');
const authored = file === resolve('assets-source/reference-boat.glb');
const doc = await io.read(file);
const root = doc.getRoot();
const bounds = new Box3(), point = new Vector3();
let triangles = 0, vertices = 0, draws = 0;
const nodes = [];
for (const node of root.listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const matrix = new Matrix4().fromArray(node.getWorldMatrix());
  const parts = mesh.listPrimitives();
  const attributes = new Set();
  let nodeTriangles = 0, nodeVertices = 0;
  for (const part of parts) {
    for (const semantic of part.listSemantics()) attributes.add(semantic);
    const positions = part.getAttribute('POSITION');
    if (!positions) continue;
    nodeVertices += positions.getCount();
    if (part.getMode() === 4) nodeTriangles += (part.getIndices()?.getCount() ?? positions.getCount()) / 3;
    const value = [];
    for (let i = 0; i < positions.getCount(); i++) {
      positions.getElement(i, value);
      point.fromArray(value).applyMatrix4(matrix);
      bounds.expandByPoint(point);
    }
  }
  triangles += nodeTriangles;
  vertices += nodeVertices;
  draws += parts.length;
  nodes.push({ name: node.getName(), triangles: nodeTriangles, vertices: nodeVertices,
    primitives: parts.length, attributes: [...attributes].sort().join(', '),
    pivot: node.getWorldTranslation().map(n => +n.toFixed(3)) });
}
const textures = root.listTextures().map(t => ({ name: t.getName(), format: t.getMimeType(), size: t.getSize() }));
const joints = root.listNodes().filter(n => /^(Engine_[LR]|Prop_[LR]|Wheel)$/.test(n.getName()));
const size = bounds.getSize(new Vector3()).toArray().map(n => +n.toFixed(3));
const min = bounds.min.toArray().map(n => +n.toFixed(3));
const max = bounds.max.toArray().map(n => +n.toFixed(3));
const lines = [
  '# Boat asset audit', '',
  `File: ${file.split(/[\\/]/).at(-1)}`, '',
  '| Metric | Value |', '| --- | --- |',
  `| File bytes | ${(await stat(file)).size} |`,
  `| Triangles on screen | ${triangles} |`, `| Vertices across nodes | ${vertices} |`,
  `| Unique meshes / primitives | ${root.listMeshes().length} / ${root.listMeshes().reduce((n, m) => n + m.listPrimitives().length, 0)} |`,
  `| Material count | ${root.listMaterials().length} |`, `| Mesh primitive draws before instancing | ${draws} |`,
  `| Texture count | ${textures.length} |`, `| Bounds size in glTF metres | ${size.join(' × ')} |`,
  `| Bounds minimum / maximum | ${min.join(', ')} / ${max.join(', ')} |`,
  `| Textures | ${textures.map(t => `${t.name} ${t.format} ${t.size?.join(' × ') ?? 'unknown size'}`).join('; ') || 'none'} |`, '',
  '| Node | Triangles | Pivot in glTF space | Attributes |', '| --- | ---: | --- | --- |',
  ...nodes.map(n => `| ${n.name} | ${n.triangles} | ${n.pivot.join(', ')} | ${n.attributes} |`), '',
  `Joint origins ${joints.map(n => n.getName() + ' (' + n.getWorldTranslation().map(v => +v.toFixed(3)).join(', ') + ')').join('; ') || 'none'}.`, '',
  authored ? 'The authored Blender source uses +Y forward and +Z up. Its glTF export uses -Z forward and +Y up. '
    + 'The waterline is Y=0 and static geometry is centred at the origin. '
    + 'Engine, propeller and wheel pivots are separate nodes. Orientation and real world scale '
    + 'are known from the authoring script.' : 'Forward direction, scale and waterline require visual confirmation for arbitrary assets.', '',
  authored ? 'The source is an original model made from the supplied reference images. The specified Meshy GLB '
    + 'was absent, so its topology and texture properties could not be audited. The authored atlas '
    + 'contains flat colours with no baked lighting. All geometry is already in metres.' : '', '',
];
const report = lines.join('\n');
if (process.argv.includes('--report')) {
  if (!authored) throw new Error('The reference report is reserved for the authored source.');
  await writeFile('docs/reference-boat-audit.md', report);
}
console.log(report);
