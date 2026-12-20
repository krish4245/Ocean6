import { readFile, writeFile } from 'node:fs/promises';
import { FloatType } from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import sharp from 'sharp';

// Rebuild the small runtime assets from the licensed photographic sources.
const hdrBytes = await readFile('public/assets/kloppenheim_05_puresky_2k.hdr');
const loader = new HDRLoader();
loader.setDataType(FloatType);
const hdr = loader.parse(hdrBytes.buffer.slice(hdrBytes.byteOffset, hdrBytes.byteOffset + hdrBytes.byteLength));
const sky = Buffer.alloc(hdr.width * hdr.height * 3);
let brightest = -1, sunX = 0, sunY = 0;
const srgb = x => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055)));
for (let y = 0; y < hdr.height; y++) for (let x = 0; x < hdr.width; x++) {
  const i = (y * hdr.width + x) * 4, j = (y * hdr.width + x) * 3;
  const r = hdr.data[i], g = hdr.data[i + 1], b = hdr.data[i + 2];
  const luminance = r * 0.2126 + g * 0.7152 + b * 0.0722;
  if (y < hdr.height / 2 && luminance > brightest) { brightest = luminance; sunX = x; sunY = y; }
  // Luminance-preserving compression keeps clouds visible around the sun.
  const exposure = 1 / (1 + luminance * 0.48);
  sky[j] = srgb(r * exposure); sky[j + 1] = srgb(g * exposure); sky[j + 2] = srgb(b * exposure);
}
await sharp(sky, { raw: { width: hdr.width, height: hdr.height, channels: 3 } })
  .resize(2048, 1024).webp({ quality: 88 }).toFile('public/assets/realistic-sky.webp');
const azimuth = ((sunX + 0.5) / hdr.width - 0.5) * Math.PI * 2;
const elevation = (0.5 - (sunY + 0.5) / hdr.height) * Math.PI;
const horizon = [0, 0, 0], row = Math.floor(hdr.height / 2) - 2;
for (let x = 0; x < hdr.width; x++) {
  const i = (row * hdr.width + x) * 4;
  const exposure = 1 / (1 + (hdr.data[i] * 0.2126 + hdr.data[i + 1] * 0.7152 + hdr.data[i + 2] * 0.0722) * 0.48);
  for (let c = 0; c < 3; c++) horizon[c] += hdr.data[i + c] * exposure / hdr.width;
}
await writeFile('src/cinematic/realisticSky.json', JSON.stringify({ azimuth, elevation, horizon }, null, 2) + '\n');

// Extract fine local contrast from the water in the photograph. The result
// perturbs reflections gently while the moving waves supply the geometry.
const n = 512;
const crop = await sharp('assets-source/realistic-ocean-reference.jpg')
  .extract({ left: 1600, top: 2150, width: 1450, height: 1450 })
  .resize(n, n).greyscale().raw().toBuffer();
const blurred = await sharp(crop, { raw: { width: n, height: n, channels: 1 } }).blur(3).raw().toBuffer();
const detail = new Float32Array(n * n);
for (let i = 0; i < detail.length; i++) detail[i] = crop[i] - blurred[i];
// Crossfade opposite borders so mipmaps remain continuous when repeated.
const band = 32;
for (const axis of [0, 1]) {
  const source = detail.slice();
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const p = axis ? y : x, distance = Math.min(p, n - 1 - p);
    if (distance >= band) continue;
    const t = 0.5 * (1 - distance / band) ** 2;
    const other = axis ? (n - 1 - y) * n + x : y * n + n - 1 - x;
    detail[y * n + x] = source[y * n + x] * (1 - t) + source[other] * t;
  }
}
const slopes = new Float32Array(n * n * 2), magnitudes = [];
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
  const i = y * n + x;
  const dx = detail[y * n + (x + 1) % n] - detail[y * n + (x + n - 1) % n];
  const dy = detail[((y + 1) % n) * n + x] - detail[((y + n - 1) % n) * n + x];
  slopes[i * 2] = dx; slopes[i * 2 + 1] = dy;
  magnitudes.push(Math.hypot(dx, dy));
}
magnitudes.sort((a, b) => a - b);
const gain = 0.8 / Math.max(0.5, magnitudes[Math.floor(magnitudes.length * 0.98)]);
const normal = Buffer.alloc(n * n * 3);
for (let i = 0; i < n * n; i++) {
  const x = Math.max(-1, Math.min(1, slopes[i * 2] * gain));
  const y = Math.max(-1, Math.min(1, slopes[i * 2 + 1] * gain));
  normal[i * 3] = Math.round(127.5 + x * 127.5);
  normal[i * 3 + 1] = Math.round(127.5 + y * 127.5);
  normal[i * 3 + 2] = 255;
}
await sharp(normal, { raw: { width: n, height: n, channels: 3 } })
  .png({ compressionLevel: 9 }).toFile('public/assets/realistic-water-detail.png');
console.log(`Photographic assets built. Sky sun elevation ${(elevation * 180 / Math.PI).toFixed(1)}°.`);
