import * as THREE from "three";
import type { Ship } from "../ship/ship";

/** Thin, broken spray sheets running aft from the bow at planing speed. */
export class BowSheet extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  constructor() {
    const positions: number[] = [], uv: number[] = [], indices: number[] = [];
    for (const side of [-1, 1]) {
      const base = positions.length / 3;
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        for (let j = 0; j <= 3; j++) {
          const s = j / 3;
          const envelope = Math.sin(Math.PI * t);
          positions.push(side * (0.22 + t * 1.05 + s * envelope * 0.62),
            s * envelope * 0.68, -3.55 + t * 5.0 + s * envelope * 0.25);
          uv.push(t, s);
        }
      }
      for (let i = 0; i < 16; i++) for (let j = 0; j < 3; j++) {
        const a = base + i * 4 + j;
        indices.push(a, a + 1, a + 4, a + 1, a + 5, a + 4);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uStrength: { value: 0 } },
      vertexShader: `
        varying vec2 vUv;
        uniform float uTime;
        void main() {
          vUv = uv;
          vec3 p = position;
          p.y += uv.y * sin(uv.x * 47.0 - uTime * 15.0) * 0.035;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uTime;
        uniform float uStrength;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
                     mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
        }
        void main() {
          float n = noise(vUv * vec2(38.0, 9.0) - vec2(uTime * 3.0, 0.0));
          float edge = sin(vUv.x * 3.14159) * (1.0 - smoothstep(0.40, 1.0, vUv.y));
          float alpha = edge * smoothstep(0.18, 0.72, n + (1.0 - vUv.y) * 0.18);
          gl_FragColor = vec4(0.85, 0.93, 0.94, alpha * uStrength * 0.72);
        }`,
    });
    super(geometry, material);
    this.name = "BowSpraySheet";
    this.renderOrder = 5;
    this.visible = false;
  }

  update(ship: Ship, waterHeight: number, time: number, visible: boolean): void {
    const strength = Math.min(1, Math.max(0, (ship.speed - 3) / 13));
    this.visible = visible && !ship.physics.airborne && strength > 0;
    this.position.set(ship.position.x, waterHeight + 0.025, ship.position.z);
    this.rotation.y = ship.heading;
    this.material.uniforms.uTime!.value = time;
    this.material.uniforms.uStrength!.value = strength;
  }

  dispose(): void { this.geometry.dispose(); this.material.dispose(); }
}
