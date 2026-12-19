import * as THREE from "three";
import type { CascadeTextures } from "../../render/cascadeTextures";
import type { QualityTier } from "../../core/params";
import type { Ship } from "../ship/ship";
import { REFERENCE_BOAT_ANCHORS } from "../ship/config";
import { placeVisualAnchor } from "../ship/visualAnchors";

const CAPACITY = 2800;
const VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aMotion;
in vec3 aLife;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uPixelScale;
uniform vec4 uSizes;
uniform int uCount;
uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform sampler2D uDisp2;
uniform sampler2D uDisp3;
out float vAlpha;
out float vSeed;
out float vKind;
void main() {
  float age = uTime - aMotion.w;
  float life = max(aLife.x, 0.001);
  vKind = aLife.z;
  vSeed = fract(aMotion.w * 0.713 + float(gl_VertexID) * 0.618);
  if (age < 0.0 || age >= life) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    vAlpha = 0.0;
    return;
  }
  vec3 p = position + aMotion.xyz * age;
  float t = age / life;
  if (vKind < 0.5) {
    // Foam follows the moving FFT surface for its entire lifetime.
    float h = texture(uDisp0, p.xz / uSizes.x).y;
    if (uCount > 1) h += texture(uDisp1, p.xz / uSizes.y).y;
    if (uCount > 2) h += texture(uDisp2, p.xz / uSizes.z).y;
    if (uCount > 3) h += texture(uDisp3, p.xz / uSizes.w).y;
    p.y = h + 0.045;
  } else {
    p.y -= 4.905 * age * age;
  }
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  float size = aLife.y * (vKind < 0.5 ? 1.0 + 0.65 * t : 0.8 + t);
  float px = size * uPixelScale * projectionMatrix[1][1] / max(0.5, -view.z);
  gl_PointSize = clamp(px, 1.0, 64.0);
  vAlpha = smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.16, 1.0, t)) * min(1.0, px * px);
  gl_Position = projectionMatrix * view;
}`;
const FRAG = /* glsl */ `
precision highp float;
in float vAlpha;
in float vSeed;
in float vKind;
uniform vec3 uTint;
out vec4 fragColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
             mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r >= 1.0 || vAlpha <= 0.0) discard;
  float n = noise(p * 4.5 + vSeed * 47.0);
  float edge = 1.0 - smoothstep(0.50 + n * 0.22, 0.96, r);
  float detail = vKind < 0.5 ? mix(0.48, 1.0, noise(p * 12.0 + vSeed * 13.0)) : 1.0;
  fragColor = vec4(uTint * (0.8 + 0.2 * n), edge * detail * vAlpha * (vKind > 1.5 ? 0.23 : 0.82));
}`;

/** Fixed-size surface foam and ballistic landing droplets. Motion runs in the vertex shader. */
export class FoamTrail {
  private readonly anchor = new THREE.Vector3();
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.RawShaderMaterial>;
  private readonly positions = new Float32Array(CAPACITY * 3);
  private readonly motion = new Float32Array(CAPACITY * 4);
  private readonly life = new Float32Array(CAPACITY * 3);
  private readonly material: THREE.RawShaderMaterial;
  private cursor = 0;
  private carry = 0;
  private landing = 0;
  private seed = 0x179a34;
  private activeCapacity = 1400;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("aMotion", new THREE.BufferAttribute(this.motion, 4).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("aLife", new THREE.BufferAttribute(this.life, 3).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false,
      uniforms: {
        uTime: { value: 0 }, uPixelScale: { value: 500 }, uCount: { value: 1 },
        uSizes: { value: new THREE.Vector4(1, 1, 1, 1) },
        uDisp0: { value: null }, uDisp1: { value: null }, uDisp2: { value: null }, uDisp3: { value: null },
        uTint: { value: new THREE.Vector3(0.82, 0.91, 0.91) },
      },
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    this.points.name = "PersistentFoam";
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, time: number, life: number, size: number, kind: number): void {
    const i = this.cursor++ % this.activeCapacity;
    const p = i * 3, m = i * 4;
    this.positions[p] = x; this.positions[p + 1] = y; this.positions[p + 2] = z;
    this.motion[m] = vx; this.motion[m + 1] = vy; this.motion[m + 2] = vz; this.motion[m + 3] = time;
    this.life[p] = life; this.life[p + 1] = size; this.life[p + 2] = kind;
  }

  update(dt: number, time: number, ship: Ship, cascades: readonly CascadeTextures[], quality: QualityTier, pixelHeight: number, visible: boolean): void {
    const cap = quality === "low" ? 500 : quality === "medium" ? 1100 : quality === "high" ? 2000 : CAPACITY;
    if (cap !== this.activeCapacity) {
      this.reset();
      this.activeCapacity = cap;
      this.points.geometry.setDrawRange(0, cap);
    }
    this.points.visible = visible;
    if (!visible) { this.landing = ship.physics.landingSequence; return; }
    const u = this.material.uniforms;
    u.uTime!.value = time;
    u.uPixelScale!.value = pixelHeight * 0.5;
    u.uCount!.value = cascades.length;
    const sizes = u.uSizes!.value as THREE.Vector4;
    for (let i = 0; i < 4; i++) {
      const c = cascades[i] ?? cascades[0]!;
      sizes.setComponent(i, c.size);
      u["uDisp" + i]!.value = c.displacement;
    }
    const speed = Math.abs(ship.speed);
    const sin = Math.sin(ship.heading), cos = Math.cos(ship.heading);
    const fx = -sin, fz = -cos, rx = cos, rz = -sin;
    const x = ship.position.x, z = ship.position.z;
    let count = 0;
    if (!ship.physics.airborne && speed > 1.8) {
      this.carry += dt * Math.min(115, speed * (quality === "low" ? 2 : 5));
      count = Math.floor(this.carry);
      this.carry -= count;
      const skid = Math.abs(ship.physics.rudder);
      for (let i = 0; i < count; i++) {
        const side = this.random() < 0.5 ? -1 : 1;
        const bow = this.random() < 0.23 + skid * 0.20;
        const along = bow ? ship.length * (0.12 + this.random() * 0.30) : -ship.length * (0.48 + this.random() * 0.25);
        const cross = side * ship.beam * (bow ? 0.38 + this.random() * 0.24 : 0.10 + this.random() * 0.34);
        let px = x + fx * along + rx * cross, pz = z + fz * along + rz * cross;
        if (ship.modelKind === "reference") {
          const anchor = bow ? REFERENCE_BOAT_ANCHORS.bowSpray : REFERENCE_BOAT_ANCHORS.wash[side < 0 ? 0 : 1]!;
          placeVisualAnchor(this.anchor, ship, anchor, bow ? side * 0.32 : (this.random() - 0.5) * 0.8, this.random() * (bow ? 0.5 : 2));
          px = this.anchor.x; pz = this.anchor.z;
        }
        this.spawn(px, 0, pz,
          (this.random() - 0.5) * 0.22, 0, (this.random() - 0.5) * 0.22,
          time, 10 + this.random() * 10, 0.22 + this.random() * 0.55, 0);
      }
    }
    if (ship.physics.landingSequence !== this.landing) {
      this.landing = ship.physics.landingSequence;
      const impact = Math.min(14, ship.physics.lastLandingImpact);
      const droplets = Math.round(Math.min(190, impact * (quality === "low" ? 4 : 13)));
      for (let i = 0; i < droplets; i++) {
        const a = this.random() * Math.PI * 2, d = 1 + this.random() * impact * 0.35;
        const kind = this.random() < 0.25 ? 2 : 1;
        this.spawn(x + Math.cos(a) * ship.beam * 0.4, ship.position.y + 0.15, z + Math.sin(a) * ship.length * 0.25,
          Math.cos(a) * d, 1.2 + this.random() * impact * 0.65, Math.sin(a) * d,
          time, 0.45 + this.random() * 0.75, kind === 2 ? 0.38 : 0.065 + this.random() * 0.10, kind);
      }
      count += droplets;
    }
    if (count) for (const name of ["position", "aMotion", "aLife"]) this.points.geometry.getAttribute(name).needsUpdate = true;
  }

  reset(): void {
    this.life.fill(0);
    this.points.geometry.getAttribute("aLife").needsUpdate = true;
    this.cursor = this.carry = 0;
  }

  dispose(): void { this.points.geometry.dispose(); this.material.dispose(); }
}
