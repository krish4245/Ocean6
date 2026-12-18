import * as THREE from "three";

/** Small linear-colour LUT with warm highlights and cool, lifted shadows. */
export function makeGradeLut(): THREE.Data3DTexture {
  const n = 16, data = new Uint8Array(n * n * n * 4);
  const byte = (v: number): number => Math.round(255 * Math.max(0, Math.min(1, v)));
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const i = ((b * n + g) * n + r) * 4;
    const x = r / (n - 1), y = g / (n - 1), z = b / (n - 1);
    const l = 0.2126 * x + 0.7152 * y + 0.0722 * z;
    const shadow = (1 - l) ** 2, high = l ** 2;
    data[i] = byte(x + 0.009 * shadow + 0.018 * high);
    data[i + 1] = byte(y + 0.014 * shadow + 0.004 * high);
    data[i + 2] = byte(z + 0.022 * shadow - 0.012 * high);
    data[i + 3] = 255;
  }
  const texture = new THREE.Data3DTexture(data, n, n, n);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
