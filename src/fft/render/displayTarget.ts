import * as THREE from "three";

/**
 * A display-ready target for legacy passes that request Three's XR output path.
 * Three r186 reads texture.colorSpace for XR targets. It must be a registered
 * color space, even when the physical attachment is explicitly RGBA8.
 */
export function createDisplayTarget(samples = 0): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.SRGBColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: true,
    stencilBuffer: false,
    samples,
  });
  target.texture.internalFormat = "RGBA8";
  (target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
  return target;
}
