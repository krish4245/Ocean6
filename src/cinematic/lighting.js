import { HalfFloatType, LinearMipmapLinearFilter } from 'three';
import { CubeRenderTarget } from 'three/webgpu';

/** The common cube target supports both WebGPURenderer backends. */
export function createSkyEnvironment() {
  return new CubeRenderTarget(128, {
    type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
  });
}

/** Apply the sky's linear tint while keeping light intensity independent of color. */
export function applySunLighting(sun, hemi, water, origin) {
  sun.position.copy(water.sun.value).multiplyScalar(100).add(origin);
  sun.target.position.copy(origin);
  const tint = water.sunColor.value;
  sun.color.copy(tint).multiplyScalar(1 / Math.max(tint.r, tint.g, tint.b, 1e-6));
  sun.intensity = 0.5 + 2.4 * Math.max(0, water.sun.value.y);
  hemi.intensity = 0.5 + 1.2 * Math.max(0, water.sun.value.y);
}
