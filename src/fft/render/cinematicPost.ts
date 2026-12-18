import * as THREE from "three";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import { FullscreenPass } from "../gpu/passes/FullscreenPass";
import type { QualityTier } from "../core/params";

const GLOW = /* glsl */ `
precision highp float;
uniform sampler2D uFrame;
uniform vec2 uTexel;
uniform vec2 uSunUv;
uniform float uShafts;
out vec4 fragColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 bright(vec2 uv) {
  vec3 c = texture(uFrame, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  return c * smoothstep(0.72, 0.98, lum(c));
}
void main() {
  vec2 uv = gl_FragCoord.xy * uTexel * 2.0;
  vec3 bloom = bright(uv) * 0.28;
  bloom += (bright(uv + vec2(2.0, 0.0) * uTexel) + bright(uv - vec2(2.0, 0.0) * uTexel)
          + bright(uv + vec2(0.0, 2.0) * uTexel) + bright(uv - vec2(0.0, 2.0) * uTexel)) * 0.18;
  vec3 rays = vec3(0.0);
  if (uShafts > 0.0) {
    vec2 stepUv = (uSunUv - uv) * 0.055;
    for (int i = 1; i <= 6; i++) {
      vec2 q = uv + stepUv * float(i);
      rays += bright(q) * (1.0 - float(i) * 0.10);
    }
  }
  fragColor = vec4(bloom + rays * (uShafts * 0.075), 1.0);
}`;

const GRADE = /* glsl */ `
precision highp float;
uniform sampler2D uFrame;
uniform sampler2D uGlow;
uniform sampler3D uLut;
uniform vec2 uSunUv;
uniform float uSun;
uniform float uAspect;
uniform float uBoost;
uniform float uTime;
uniform float uSplash;
uniform float uGlowOn;
out vec4 fragColor;
uniform vec2 uSize;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 p = uv - 0.5;
  vec2 aspectP = p * vec2(uAspect, 1.0);
  float edge = smoothstep(0.22, 0.72, length(aspectP));
  vec2 shift = p * edge * 0.002;
  vec3 c = vec3(texture(uFrame, uv + shift).r, texture(uFrame, uv).g, texture(uFrame, uv - shift).b);
  if (uBoost > 0.0) {
    vec3 smear = texture(uFrame, uv - p * edge * 0.018).rgb
               + texture(uFrame, uv - p * edge * 0.036).rgb
               + texture(uFrame, uv - p * edge * 0.054).rgb;
    c = mix(c, smear / 3.0, edge * uBoost * 0.45);
  }
  if (uGlowOn > 0.5) c += texture(uGlow, uv).rgb * 0.13;
  // Display-referred 16³ colour LUT, with texel-centre addressing.
  c = texture(uLut, clamp(c, 0.0, 1.0) * (15.0 / 16.0) + 0.5 / 16.0).rgb;
  vec2 sd = (uv - uSunUv) * vec2(uAspect, 1.0);
  float flare = exp(-length(sd) * 24.0) * 0.12;
  vec2 ghost = (uv - (0.5 - (uSunUv - 0.5) * 0.45)) * vec2(uAspect, 1.0);
  flare += exp(-length(ghost) * 75.0) * 0.035;
  c += vec3(1.0, 0.68, 0.36) * flare * uSun;
  // Sparse water marks stay at the edges and disappear after a landing.
  if (uSplash > 0.0) {
    vec2 cell = floor(uv * vec2(15.0, 9.0));
    vec2 f = fract(uv * vec2(15.0, 9.0)) - 0.5;
    float drop = (1.0 - smoothstep(0.04, 0.19, length(f * vec2(1.0, 0.7)))) * step(0.87, hash(cell));
    c += vec3(0.20, 0.25, 0.27) * drop * edge * uSplash;
  }
  c *= 1.0 - edge * 0.105;
  c += (hash(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * 0.008;
  fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

function makeGradeLut(): THREE.Data3DTexture {
  const n = 16, data = new Uint8Array(n * n * n * 4);
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const i = ((b * n + g) * n + r) * 4;
    const x = r / (n - 1), y = g / (n - 1), z = b / (n - 1);
    const l = 0.2126 * x + 0.7152 * y + 0.0722 * z;
    const shadow = (1 - l) ** 2, high = l ** 2;
    const byte = (v: number): number => Math.round(255 * Math.max(0, Math.min(1, v)));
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

/** Display-space grade, highlight bloom, sun shafts and optional SMAA. */
export class CinematicPost {
  private readonly frame = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: true });
  private readonly glow = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: false });
  private readonly graded = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: false });
  private readonly lut = makeGradeLut();
  private readonly smaa = new SMAAPass();
  private readonly sunUv = new THREE.Vector2();
  private readonly sunPoint = new THREE.Vector3();
  private readonly size = new THREE.Vector2();
  private readonly glowPass = new FullscreenPass(GLOW, {
    uFrame: { value: this.frame.texture }, uTexel: { value: new THREE.Vector2() },
    uSunUv: { value: this.sunUv }, uShafts: { value: 0 },
  });
  private readonly gradePass = new FullscreenPass(GRADE, {
    uFrame: { value: this.frame.texture }, uGlow: { value: this.glow.texture }, uLut: { value: this.lut },
    uSunUv: { value: this.sunUv }, uSun: { value: 0 }, uAspect: { value: 1 },
    uBoost: { value: 0 }, uTime: { value: 0 }, uSplash: { value: 0 }, uGlowOn: { value: 1 },
    uSize: { value: new THREE.Vector2(1, 1) },
  });
  private lastLanding = 0;
  private splash = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    // Match the display-ready output used by the existing raw ocean shaders.
    this.frame.texture.internalFormat = "RGBA8";
    (this.frame as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    this.smaa.renderToScreen = true;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, sun: THREE.Vector3, time: number, dt: number,
    boost: boolean, landing: number, impact: number, quality: QualityTier, photo: boolean): void {
    const r = this.renderer;
    r.getDrawingBufferSize(this.size);
    const w = Math.max(1, this.size.x | 0), h = Math.max(1, this.size.y | 0);
    const hw = Math.max(1, Math.ceil(w / 2)), hh = Math.max(1, Math.ceil(h / 2));
    if (this.frame.width !== w || this.frame.height !== h) {
      this.frame.setSize(w, h);
      this.graded.setSize(w, h);
      this.glow.setSize(hw, hh);
      this.smaa.setSize(w, h);
    }
    camera.updateMatrixWorld();
    this.sunPoint.copy(camera.position).addScaledVector(sun, 1000).project(camera);
    const inView = this.sunPoint.z > -1 && this.sunPoint.z < 1 && Math.abs(this.sunPoint.x) < 1.5 && Math.abs(this.sunPoint.y) < 1.5;
    this.sunUv.set(this.sunPoint.x * 0.5 + 0.5, this.sunPoint.y * 0.5 + 0.5);
    const sunStrength = inView ? THREE.MathUtils.clamp(sun.y * 8, 0, 1) : 0;
    if (landing !== this.lastLanding) {
      this.lastLanding = landing;
      this.splash = Math.min(1, impact / 10);
    }
    this.splash *= Math.exp(-dt * 2.2);
    r.setRenderTarget(this.frame);
    r.render(scene, camera);
    const glow = quality !== "low";
    if (glow) {
      (this.glowPass.uniforms.uTexel!.value as THREE.Vector2).set(1 / w, 1 / h);
      this.glowPass.uniforms.uShafts!.value = sunStrength * (1 - THREE.MathUtils.smoothstep(sun.y, 0.08, 0.35));
      this.glowPass.render(r, this.glow);
    }
    const u = this.gradePass.uniforms;
    (u.uSize!.value as THREE.Vector2).set(w, h);
    u.uAspect!.value = w / h;
    u.uSun!.value = sunStrength;
    u.uBoost!.value = boost ? 1 : 0;
    u.uTime!.value = photo ? 0 : time;
    u.uSplash!.value = this.splash;
    u.uGlowOn!.value = glow ? 1 : 0;
    const aa = quality === "high" || quality === "ultra" || quality === "max";
    this.gradePass.render(r, aa ? this.graded : null);
    if (aa) this.smaa.render(r, this.graded, this.graded, dt, false);
  }

  dispose(): void {
    this.frame.dispose(); this.glow.dispose(); this.graded.dispose(); this.lut.dispose();
    this.glowPass.dispose(); this.gradePass.dispose(); this.smaa.dispose();
  }
}
