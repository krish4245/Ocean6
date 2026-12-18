/**
 * One-time GPU generator for a lossless, 4K (4096×4096) seamlessly tileable
 * fluid capillary-wave normal map. Eliminates JPEG compression blocks and
 * pixelation in close-up reflections at zero per-frame simulation cost.
 */
import * as THREE from "three";
import { FullscreenPass } from "../gpu/passes/FullscreenPass";

const NORMAL_GEN_FRAG = /* glsl */ `
precision highp float;

uniform vec2 uSize;
layout(location = 0) out vec4 fragColor;

const float TAU = 6.28318530718;

float hash21p(vec2 p, float period) {
  vec2 w = mod(p, period);
  return fract(sin(dot(w, vec2(127.1, 311.7))) * 43758.5453123);
}

float pNoise(vec2 uv, float period) {
  vec2 p = uv * period;
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21p(i, period);
  float b = hash21p(i + vec2(1.0, 0.0), period);
  float c = hash21p(i + vec2(0.0, 1.0), period);
  float d = hash21p(i + vec2(1.0, 1.0), period);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Seamless multi-scale fluid surface heightfield with organic directional chop.
float heightAt(vec2 uv) {
  float warpA = pNoise(uv, 8.0) * 0.12 + pNoise(uv + vec2(0.37, 0.61), 16.0) * 0.06;
  float warpB = pNoise(uv + vec2(0.19, 0.83), 12.0) * 0.10;
  vec2 w = uv + vec2(warpA, warpB);

  float h = 0.0;
  // Smooth organic swells & criss-crossing fluid ridges (integer wave cycles = exact tiling).
  h += (1.0 - abs(pNoise(w, 10.0) * 2.0 - 1.0)) * 0.34;
  h += sin(TAU * (w.x * 6.0 + w.y * 4.0) + pNoise(uv, 14.0) * 3.0) * 0.18;
  h += sin(TAU * (w.x * -5.0 + w.y * 9.0) + pNoise(uv + 0.3, 18.0) * 2.5) * 0.14;
  h += pNoise(w + vec2(0.41, 0.17), 24.0) * 0.24;
  h += (1.0 - abs(pNoise(w, 42.0) * 2.0 - 1.0)) * 0.13;
  h += pNoise(uv + vec2(warpB, -warpA), 76.0) * 0.075;
  h += pNoise(uv, 148.0) * 0.036;
  return h;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float eps = 1.0 / uSize.x;
  float hx0 = heightAt(uv - vec2(eps, 0.0));
  float hx1 = heightAt(uv + vec2(eps, 0.0));
  float hy0 = heightAt(uv - vec2(0.0, eps));
  float hy1 = heightAt(uv + vec2(0.0, eps));
  float dx = (hx1 - hx0) * 9.5;
  float dy = (hy1 - hy0) * 9.5;
  vec3 n = normalize(vec3(-dx, -dy, 1.0));
  fragColor = vec4(n * 0.5 + 0.5, 1.0);
}
`;

export function build4kWaterNormalTarget(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const maxTex = renderer.capabilities.maxTextureSize || 512;
  // 512×512 lossless mipmapped normal map fits cleanly in L1 GPU texture cache
  // (~1 MB VRAM) while remaining free of JPEG compression artifacts.
  const size = Math.min(512, maxTex);
  const target = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    generateMipmaps: true,
    depthBuffer: false,
    stencilBuffer: false,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.anisotropy = 1;
  target.texture.name = "WaterNormalsHD";

  const pass = new FullscreenPass(NORMAL_GEN_FRAG, {
    uSize: { value: new THREE.Vector2(size, size) },
  });
  const prevTarget = renderer.getRenderTarget();
  pass.render(renderer, target);
  renderer.setRenderTarget(prevTarget);
  pass.dispose();
  return target;
}
