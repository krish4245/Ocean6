import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  attribute, cameraPosition, cross, float, fract, length, max, positionGeometry,
  smoothstep, uniform, uv, varying, vec3,
} from 'three/tsl';

const CAPACITY = 6000;
const COUNTS = { low: 250, medium: 1000, high: 3000, ultra: 4800, max: CAPACITY };

/** A world-anchored, camera-wrapped curtain of instanced rain streaks. */
export class GpuRain {
  constructor() {
    this.time = uniform(0);
    this.intensity = uniform(0);
    this.right = uniform(new THREE.Vector3(1, 0, 0));
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(quad.index);
    for (const [name, value] of Object.entries(quad.attributes)) geometry.setAttribute(name, value);
    const seeds = new Float32Array(CAPACITY * 4);
    let seed = 0x6d2b79f5;
    for (let i = 0; i < seeds.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      seeds[i] = seed / 4294967296;
    }
    geometry.setAttribute('aRainSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geometry.instanceCount = 0;
    quad.dispose();

    const s = attribute('aRainSeed', 'vec4');
    const volume = vec3(64, 56, 64);
    // Wrap each drop around the camera at the volume boundary. The fading
    // distance hides the wrap, and world-space seeds preserve parallax.
    const velocity = vec3(2.7, -18, 0.65).mul(s.w.mul(0.32).add(0.84));
    const phase = s.xyz.add(velocity.mul(this.time).div(volume)).sub(cameraPosition.div(volume)).add(0.5);
    const center = fract(phase).sub(0.5).mul(volume).add(cameraPosition);
    const toDrop = center.sub(cameraPosition);
    const distance = length(toDrop);
    const axis = vec3(-2.7, 18, -0.65).normalize();
    const side = cross(axis, toDrop).add(this.right.mul(0.0001)).normalize();
    const width = max(distance.mul(0.0014), 0.006);
    const height = s.w.mul(0.22).add(0.18).mul(distance.mul(0.006).add(1));
    const material = new MeshBasicNodeMaterial({ color: 0xbad0dd, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    material.forceSinglePass = true;
    material.positionNode = center.add(side.mul(positionGeometry.x).mul(width))
      .add(axis.mul(positionGeometry.y).mul(height));
    const d = varying(distance);
    const q = uv().sub(0.5).mul(2);
    const taper = float(1).sub(q.x.mul(q.x)).clamp(0, 1).mul(float(1).sub(q.y.mul(q.y)).clamp(0, 1));
    const fade = smoothstep(0.7, 2, d).mul(float(1).sub(smoothstep(15, 26, d)));
    material.opacityNode = taper.mul(fade).mul(this.intensity).mul(0.55);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  update(camera, time, weather, quality) {
    const intensity = weather?.rainEnabled ? Math.max(0, Math.min(1, weather.rain || 0)) : 0;
    const count = Math.round((COUNTS[quality] || 0) * Math.pow(intensity, 0.7));
    this.time.value = time;
    this.intensity.value = intensity;
    this.right.value.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0 && camera.position.y > -0.25;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
