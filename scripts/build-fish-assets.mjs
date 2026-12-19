import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { ktx2 } from 'ktx2-encoder/gltf-transform';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import * as THREE from 'three';
import sharp from 'sharp';

// The source is the original shape and color specification in assets-source/fish.
// Geometry faces +X, with +Y up and the origin at the body's center.
const source = new URL('../assets-source/fish/species.json', import.meta.url);
const spec = JSON.parse(await readFile(source, 'utf8'));
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const clamp = x => Math.max(0, Math.min(1, x));

function bodyRadius(t, family) {
  const shape = Math.pow(Math.max(0, Math.sin(Math.PI * t)), 0.72) * (0.77 + 0.28 * t);
  return [
    family.height * (shape + 0.095 * (1 - t) + 0.018 * t),
    family.width * (shape + 0.12 * (1 - t) + 0.025 * t),
  ];
}

function fishGeometry(family) {
  const positions = [], uvs = [], indices = [];
  const vertex = (x, y, z) => {
    const i = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(clamp(x + 0.5), clamp(0.5 - y / (2 * family.height)));
    return i;
  };
  const sides = 10, rings = 16;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, x = mix(-0.34, 0.5, t);
    const [ry, rz] = bodyRadius(t, family);
    for (let j = 0; j < sides; j++) {
      const angle = j / sides * Math.PI * 2;
      vertex(x, ry * Math.cos(angle), rz * Math.sin(angle));
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = i * sides + j, b = i * sides + (j + 1) % sides;
    indices.push(a, b, a + sides, b, b + sides, a + sides);
  }
  // Close the small openings at the mouth and the base of the tail.
  const tailCap = vertex(-0.34, 0, 0), headCap = vertex(0.5, 0, 0);
  for (let j = 0; j < sides; j++) {
    const n = (j + 1) % sides;
    indices.push(tailCap, n, j, headCap, rings * sides + j, rings * sides + n);
  }
  // Separate fin vertices give the fins crisp edges and a thin central ridge.
  const fin = (points, thickness = 0.008) => {
    const center = [0, 0, 0];
    for (const p of points) for (let k = 0; k < 3; k++) center[k] += p[k] / points.length;
    const front = vertex(center[0], center[1], center[2] + thickness);
    const back = vertex(center[0], center[1], center[2] - thickness);
    const rim = points.map(p => vertex(...p));
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i], b = rim[(i + 1) % rim.length];
      indices.push(front, a, b, back, b, a);
    }
  };
  const h = family.height, tail = family.tail;
  fin([[-0.32, 0.02, 0], [-0.50, tail, 0], [-0.455, 0, 0], [-0.34, -0.015, 0]]);
  fin([[-0.34, 0.015, 0], [-0.455, 0, 0], [-0.50, -tail, 0], [-0.32, -0.02, 0]]);
  fin([[-0.22, h * 0.67, 0], [-0.20, h + family.dorsal, 0], [0.04, h * 0.94, 0], [0.18, h * 0.72, 0]]);
  fin([[-0.25, -h * 0.60, 0], [-0.19, -h * 1.02, 0], [0.02, -h * 0.87, 0], [0.08, -h * 0.70, 0]]);
  for (const side of [-1, 1]) {
    fin([[0.18, 0, side * family.width * 0.83], [-0.06, -h * 0.55, side * family.width * 1.8],
      [0.02, -h * 0.10, side * family.width * 1.12]], 0.005);
    fin([[0.06, -h * 0.65, side * family.width * 0.25], [-0.06, -h * 1.12, side * family.width * 0.45],
      [-0.04, -h * 0.70, side * family.width * 0.2]], 0.004);
    // The eyes are slightly raised, with color supplied by the atlas.
    const x = 0.375, y = h * 0.22, t = (x + 0.34) / 0.84;
    const [ry, rz] = bodyRadius(t, family);
    const z = side * rz * Math.sqrt(Math.max(0, 1 - (y / ry) ** 2));
    const start = positions.length / 3, slices = 7, bands = 4;
    for (let i = 0; i <= bands; i++) for (let j = 0; j < slices; j++) {
      const phi = Math.PI * (0.015 + 0.97 * i / bands), a = j / slices * Math.PI * 2;
      vertex(x + 0.035 * Math.cos(phi), y + 0.035 * Math.sin(phi) * Math.cos(a),
        z + 0.019 * Math.sin(phi) * Math.sin(a));
    }
    for (let i = 0; i < bands; i++) for (let j = 0; j < slices; j++) {
      const a = start + i * slices + j, b = start + i * slices + (j + 1) % slices;
      indices.push(a, a + slices, b, a + slices, b + slices, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

async function makeAtlases(tile) {
  const width = tile * 3, height = tile * 2, gutter = tile / 64;
  const base = Buffer.alloc(width * height * 4), normal = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const speciesIndex = Math.floor(y / tile) * 3 + Math.floor(x / tile);
    const species = spec.species[speciesIndex], family = spec.families[Math.floor(speciesIndex / 2)];
    const u = clamp((x % tile - gutter) / (tile - 2 * gutter - 1));
    const v = clamp((y % tile - gutter) / (tile - 2 * gutter - 1));
    let rgb = blend(species.back, species.flank, smooth(0.08, 0.52, v));
    rgb = blend(rgb, species.belly, smooth(0.52, 0.94, v));
    const wave = Math.sin(u * 27 + v * 7);
    let mark = 0;
    if (species.pattern === 'waves') {
      mark = smooth(0.70, 0.95, Math.cos(u * 68 + 2.1 * Math.sin(v * 16))) * (1 - smooth(0.35, 0.69, v));
    } else if (species.pattern === 'bars' || species.pattern === 'bands') {
      const frequency = species.pattern === 'bars' ? 55 : 39;
      mark = smooth(0.63, 0.94, Math.cos(u * frequency + v * 1.8)) *
        (1 - smooth(0.76, 0.96, v)) * smooth(0.08, 0.18, u) * (1 - smooth(0.79, 0.9, u));
    } else if (species.pattern === 'lateral') {
      mark = (1 - smooth(0.018, 0.052, Math.abs(v - 0.5 - wave * 0.015))) * smooth(0.05, 0.15, u);
    } else {
      mark = smooth(0.68, 0.96, Math.cos(u * 91 + v * 6)) * 0.22;
    }
    rgb = blend(rgb, species.mark, mark * 0.8);
    // The gill line curves around the cheek, with a bright edge toward the head.
    const gillX = 0.77 + 0.045 * Math.cos((v - 0.5) * 6);
    const gill = (1 - smooth(0.002, 0.008, Math.abs(u - gillX))) * (1 - smooth(0.32, 0.42, Math.abs(v - 0.5)));
    rgb = blend(rgb, species.back, gill * 0.75);
    const eyeV = 0.5 - 0.11;
    const eyeDist = Math.hypot(u - 0.875, (v - eyeV) * 2 * family.height);
    rgb = blend(rgb, [202, 173, 92], (1 - smooth(0.035, 0.042, eyeDist)) * 0.95);
    rgb = blend(rgb, [16, 24, 25], 1 - smooth(0.024, 0.029, eyeDist));
    rgb = blend(rgb, [232, 239, 220], (1 - smooth(0.003, 0.009, Math.hypot(u - 0.883, (v - eyeV + 0.022) * 2 * family.height))) * 0.85);
    const row = Math.floor(v * 22);
    const sx = u * 42 * Math.PI * 2 + (row % 2) * Math.PI;
    const sy = v * 22 * Math.PI * 2;
    const scales = Math.sin(sx + 0.8 * Math.cos(sy));
    const strength = smooth(0.1, 0.24, u) * (1 - smooth(0.74, 0.85, u)) * 0.11;
    const nx = Math.sin(sx) * strength, ny = Math.cos(sy) * Math.cos(sx) * strength * 0.65;
    const nz = Math.sqrt(1 - nx * nx - ny * ny);
    const brightness = 1 + scales * 0.022 * strength / 0.11;
    const p = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) base[p + c] = Math.round(Math.min(255, rgb[c] * brightness));
    base[p + 3] = 255;
    normal[p] = Math.round((nx * 0.5 + 0.5) * 255);
    normal[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    normal[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    normal[p + 3] = Math.round((0.32 + 0.09 * v + 0.025 * scales) * 255);
  }
  const png = data => sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return [await png(base), await png(normal)];
}

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
const imageDecoder = async buffer => {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
for (const [tier, tile] of [['high', 512], ['low', 256]]) {
  const doc = new (await import('@gltf-transform/core')).Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('Fish life');
  doc.getRoot().setDefaultScene(scene);
  const [base, normal] = await makeAtlases(tile);
  const baseTex = doc.createTexture('FishBaseColor').setImage(base).setMimeType('image/png');
  const normalTex = doc.createTexture('FishNormalRoughness').setImage(normal).setMimeType('image/png');
  const mat = doc.createMaterial('FishSurface').setBaseColorTexture(baseTex).setNormalTexture(normalTex)
    .setMetallicFactor(0.25).setRoughnessFactor(0.4).setDoubleSided(true);
  for (const family of spec.families) {
    const geo = fishGeometry(family);
    const accessor = (name, type, array) => doc.createAccessor(name).setType(type).setArray(array).setBuffer(buffer);
    const primitive = doc.createPrimitive().setMaterial(mat)
      .setIndices(accessor('Indices', 'SCALAR', new Uint16Array(geo.index.array)))
      .setAttribute('POSITION', accessor('Position', 'VEC3', geo.getAttribute('position').array))
      .setAttribute('NORMAL', accessor('Normal', 'VEC3', geo.getAttribute('normal').array))
      .setAttribute('TEXCOORD_0', accessor('UV', 'VEC2', geo.getAttribute('uv').array));
    const mesh = doc.createMesh(family.name).addPrimitive(primitive);
    scene.addChild(doc.createNode(family.name).setMesh(mesh));
    console.log(family.name, geo.index.count / 3, 'triangles');
    geo.dispose();
  }
  // Encode float positions directly so each mesh remains in an identity transform.
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await doc.transform(
    ktx2({ pattern: /^FishBaseColor$/, imageDecoder, isUASTC: false, qualityLevel: 220,
      isPerceptual: true, isSetKTX2SRGBTransferFunc: true, generateMipmap: true }),
    ktx2({ pattern: /^FishNormalRoughness$/, imageDecoder, isUASTC: true,
      isNormalMap: false, isPerceptual: false, isSetKTX2SRGBTransferFunc: false,
      needSupercompression: true, generateMipmap: true }),
  );
  const bytes = await io.writeBinary(doc);
  const check = await io.readBinary(bytes);
  if (check.getRoot().listMeshes().length !== 3 ||
    check.getRoot().listTextures().some(t => t.getMimeType() !== 'image/ktx2')) {
    throw new Error('Fish asset verification failed');
  }
  const output = new URL('../public/assets/fish-life-' + tier + '.glb', import.meta.url);
  await writeFile(output, bytes);
  console.log(fileURLToPath(output), bytes.byteLength, 'bytes');
}
