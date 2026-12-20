import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  Fn, If, attribute, cameraPosition, color, equirectUV, exp, float, floor, fract, max, mix,
  positionGeometry, positionLocal, positionWorld, pow, smoothstep, texture, transformNormalToView,
  uniform, vec2, vec3, sin, cos, dot, clamp, reflect, length, uv,
} from 'three/tsl';
import { clipmapGeometry, snapCamera } from '../fft/render/clipmap';
import { REFERENCE_BOAT_ANCHORS } from '../fft/app/ship/config';
import { placeVisualAnchor } from '../fft/app/ship/visualAnchors';
import { createWaterRefraction } from './waterRefraction';
import skyMetadata from './realisticSky.json';

// Pool sizes and emission rates follow the selected quality tier.
export const PARTICLE_BUDGETS = {
  low: { foam: 300, spray: 32 },
  medium: { foam: 700, spray: 96 },
  high: { foam: 1200, spray: 192 },
  ultra: { foam: 1800, spray: 256 },
  max: { foam: 1800, spray: 256 },
};

// Inline arithmetic works on both shader backends. MaterialX's generated
// functions can retain a WGSL body after a failed WebGPU startup, which the
// GLSL builder cannot parse when the renderer falls back in the same tab.
function cloudHash(p) {
  const q = fract(p.mul(vec2(123.34, 456.21)));
  const r = q.add(dot(q, q.add(45.32)));
  return fract(r.x.mul(r.y));
}

function cloudNoise2d(p) {
  const cell = floor(p), f = fract(p);
  const t = f.mul(f).mul(vec2(3).sub(f.mul(2)));
  const a = mix(cloudHash(cell), cloudHash(cell.add(vec2(1, 0))), t.x);
  const b = mix(cloudHash(cell.add(vec2(0, 1))), cloudHash(cell.add(vec2(1, 1))), t.x);
  return mix(a, b, t.y);
}

function cloudFractal(p) {
  const turn = v => vec2(v.x.mul(0.8).add(v.y.mul(0.6)), v.y.mul(0.8).sub(v.x.mul(0.6))).mul(2.08).add(7.1);
  const q = turn(p), r = turn(q);
  return cloudNoise2d(p).mul(0.57).add(cloudNoise2d(q).mul(0.28)).add(cloudNoise2d(r).mul(0.15));
}

function detailNormal() {
  const n = 128, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = x / n * Math.PI * 2, b = y / n * Math.PI * 2, i = (y * n + x) * 4;
    const dx = Math.cos(7*a+3*b)*0.35 + Math.cos(19*a-11*b)*0.22 + Math.cos(31*a+17*b)*0.13;
    const dz = Math.cos(7*a+3*b)*0.15 - Math.cos(19*a-11*b)*0.18 + Math.cos(31*a+17*b)*0.12;
    data[i] = Math.round(127.5 + dx * 120); data[i+1] = Math.round(127.5 + dz * 120);
    data[i+2] = 255; data[i+3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, n);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.needsUpdate = true;
  return tex;
}

// Rotate a world-space ray into the photographed panorama without per-pixel trig.
function photoDirection(dir, rotation) {
  return vec3(dir.x.mul(rotation.x).add(dir.z.mul(rotation.y)), max(dir.y, 0.001),
    dir.z.mul(rotation.x).sub(dir.x.mul(rotation.y))).normalize();
}

/** TSL materials use the same displacement and slope textures written by the FFT. */
export class CinematicOcean {
  constructor(sim, quality = 'high', style = 'cinematic', photography = null) {
    this.sim = sim;
    this.realistic = style === 'realistic';
    this.photography = photography;
    this.photoRotation = uniform(new THREE.Vector2(1, 0));
    this.photoStrength = uniform(0);
    this.origin = uniform(new THREE.Vector2());
    this.clock = uniform(0);
    this.sun = uniform(new THREE.Vector3(0, 1, 0));
    this.horizon = uniform(new THREE.Color());
    this.zenith = uniform(new THREE.Color());
    this.sunColor = uniform(new THREE.Color());
    this.deep = uniform(new THREE.Color());
    this.trans = uniform(new THREE.Color());
    this.absorption = uniform(new THREE.Color());
    this.waterAbsorption = uniform(new THREE.Vector3(0.28, 0.09, 0.055));
    this.depth = uniform(32);
    this.fresnelF0 = uniform(0.02);
    this.sssStrength = uniform(1.65);
    this.sssPower = uniform(2.9);
    this.foamGain = uniform(1);
    this.foamThreshold = uniform(0.78);
    this.cover = uniform(0.36);
    this.rain = uniform(0);
    this.wind = uniform(new THREE.Vector2(1, 0));
    this.detail = detailNormal();
    this.dispNodes = sim.cascades.map(c => texture(c.displacement));
    this.normalNodes = sim.cascades.map(c => texture(c.normals[c.current]));

    const local = positionLocal.xz;
    const world = local.add(this.origin);
    const distance = length(local);
    const seam = attribute('seam', 'vec2');
    const wavePhase = (p, w) => dot(p, vec2(w.x, w.z)).mul(w.k).sub(this.clock.mul(w.omega)).add(w.phase);
    const displacementAt = (p) => {
      let d = vec3(0);
      if (sim.gerstner) {
        for (const w of sim.gerstner) {
          const phase = wavePhase(p, w);
          const fade = float(1).sub(smoothstep(8 * Math.PI / w.k, 24 * Math.PI / w.k, distance));
          const h = sin(phase).mul(w.amplitude).mul(fade), dxy = cos(phase).mul(w.amplitude * w.chop).mul(fade);
          d = d.add(vec3(dxy.mul(w.x), h, dxy.mul(w.z)));
        }
        return d;
      }
      sim.cascades.forEach((c, i) => {
        const fade = float(1).sub(smoothstep(c.size * 4, c.size * 12, distance));
        d = d.add(this.dispNodes[i].sample(p.div(c.size)).xyz.mul(fade));
      });
      return d;
    };
    // Odd seam vertices use the average of their two coarse neighbours.
    const displacement = sim.gerstner ? displacementAt(world)
      : displacementAt(world.add(seam)).add(displacementAt(world.sub(seam))).mul(0.5);
    const water = this.realistic
      ? new MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false, toneMapped: false })
      : new MeshStandardNodeMaterial({ roughness: 0.24, metalness: 0.04 });
    water.positionNode = vec3(local.x.add(displacement.x), displacement.y, local.y.add(displacement.z));
    const xz = positionWorld.xz;
    const viewDistance = cameraPosition.distance(positionWorld);
    let slope = vec2(0), foam = float(0);
    if (sim.gerstner) {
      for (const w of sim.gerstner) {
        const phase = wavePhase(xz, w);
        const fade = float(1).sub(smoothstep(4 * Math.PI / w.k, 16 * Math.PI / w.k, viewDistance));
        slope = slope.add(vec2(w.x, w.z).mul(cos(phase).mul(w.amplitude * w.k).mul(fade)));
        if (!this.realistic) foam = max(foam, smoothstep(0.65, 0.95, sin(phase).mul(w.amplitude * w.k * w.chop)).mul(fade).mul(0.35));
      }
    }
    sim.cascades.forEach((c, i) => {
      const fade = float(1).sub(smoothstep(c.size * 4, c.size * 12, viewDistance));
      const s = this.normalNodes[i].sample(xz.div(c.size));
      slope = slope.add(s.xy.mul(fade));
      const crestFoam = float(1).sub(smoothstep(this.foamThreshold.sub(0.2), this.foamThreshold.add(0.04), s.w));
      foam = max(foam, max(s.z, crestFoam).mul(fade));
    });
    const detailFade = float(1).sub(smoothstep(18, 95, viewDistance));
    if (!this.realistic) {
      const ripple = sin(dot(xz, this.wind).mul(4.6).add(this.clock.mul(2.4))).mul(0.045)
        .add(cos(dot(xz, vec2(-0.58, 0.81)).mul(9.1).sub(this.clock.mul(3.1))).mul(0.025));
      slope = slope.add(this.wind.mul(ripple).mul(detailFade));
    }
    const detailMap = this.realistic && photography?.available.detail ? photography.detail : this.detail;
    const d1 = texture(detailMap, xz.div(18).add(this.wind.mul(this.clock).mul(0.017))).xy.mul(2).sub(1);
    const rotated = vec2(xz.x.mul(0.8).add(xz.y.mul(0.6)), xz.y.mul(0.8).sub(xz.x.mul(0.6)));
    const d2 = texture(detailMap, rotated.div(7.3).sub(this.wind.yx.mul(this.clock).mul(0.023))).xy.mul(2).sub(1);
    slope = slope.add(d1.mul(0.15).add(d2.mul(0.075)).mul(detailFade));
    // Expanding rings perturb nearby water normals during rain.
    const rainGrid = xz.mul(0.85), rainCell = floor(rainGrid);
    const rainLocal = fract(rainGrid).sub(0.5);
    const rainSeed = fract(sin(dot(rainCell, vec2(127.1, 311.7))).mul(43758.5453));
    const rainPhase = fract(this.clock.mul(1.15).add(rainSeed));
    const rainRadius = length(rainLocal);
    const ring = float(1).sub(smoothstep(0.015, 0.075, rainRadius.sub(rainPhase.mul(0.48)).abs()))
      .mul(float(1).sub(rainPhase)).mul(float(1).sub(smoothstep(0.38, 0.49, rainRadius)));
    const rainSlope = () => rainLocal.div(max(rainRadius, 0.001)).mul(ring).mul(this.rain).mul(detailFade).mul(0.12);
    if (this.realistic) {
      // Dry weather skips the ring calculations on the lightweight path.
      const wetSlope = Fn(() => {
        const result = vec2(0).toVar();
        If(this.rain.greaterThan(0), () => { result.assign(rainSlope()); });
        return result;
      })();
      slope = slope.add(wetSlope);
    } else slope = slope.add(rainSlope());
    const normal = vec3(slope.x.negate(), 1, slope.y.negate()).normalize();
    const view = cameraPosition.sub(positionWorld).normalize();
    const fresnel = pow(float(1).sub(clamp(dot(normal, view), 0, 1)), 5)
      .mul(float(1).sub(this.fresnelF0)).add(this.fresnelF0);
    const ray = reflect(view.negate(), normal);
    const sky = mix(this.horizon, this.zenith, smoothstep(0.0, 0.8, ray.y));
    const halfVector = view.add(this.sun).normalize();
    // Wind-aligned facet widths form a broad glitter path. Distant unresolved
    // waves widen the lobe as their individual slopes disappear.
    const facet = halfVector.sub(normal);
    const along = dot(facet, vec3(this.wind.x, 0, this.wind.y));
    const across = dot(facet, vec3(this.wind.y.negate(), 0, this.wind.x));
    const blur = smoothstep(35, 400, viewDistance);
    const glint = exp(along.div(float(0.15).add(blur.mul(0.1))).pow2()
      .add(across.div(float(0.08).add(blur.mul(0.08))).pow2()).negate()).mul(0.7);
    const crest = smoothstep(0.0, 0.8, positionWorld.y);
    const opticalDepth = this.depth.mul(float(1).sub(crest.mul(0.92)));
    const deepTint = this.deep.mul(exp(this.absorption.mul(opticalDepth.negate())));
    const shallow = exp(opticalDepth.mul(-0.18)).mul(0.08).add(crest.mul(0.16));
    this.refraction = null;
    if (this.realistic) {
      const reflected = reflect(view.negate(), normal);
      const skyReflection = photography
        ? mix(sky, texture(photography.sky, equirectUV(photoDirection(reflected, this.photoRotation))).rgb, this.photoStrength)
        : sky;
      const whitecap = smoothstep(0.55, 0.95, length(slope)).mul(smoothstep(0.05, 0.65, positionWorld.y));
      const body = mix(this.deep, this.trans, crest.mul(0.12));
      const sea = mix(body, skyReflection, fresnel.mul(0.92));
      const sunGlint = pow(max(dot(reflected, this.sun), 0), 420).mul(0.65);
      const surface = mix(sea.add(this.sunColor.mul(sunGlint)), color('#d8e4df'), whitecap.mul(this.foamGain).mul(0.7));
      water.colorNode = mix(surface, this.horizon, smoothstep(300, 3200, viewDistance));
      // Blend nearby submerged life directly, without a scene-color refraction pass.
      water.opacityNode = mix(float(0.88).add(fresnel.mul(0.11)), float(1), smoothstep(18, 70, viewDistance));
      water.transparent = true;
      water.depthWrite = true;
      water.forceSinglePass = true;
    } else {
      water.colorNode = mix(mix(deepTint, this.trans, shallow), color('#d4e4df'), clamp(foam.mul(this.foamGain), 0, 1));
      water.normalNode = transformNormalToView(normal);
      this.refraction = createWaterRefraction(water.normalNode, clamp(foam.mul(this.foamGain), 0, 1), quality);
      water.backdropNode = this.refraction.backdrop;
      water.transparent = true;
      water.depthWrite = true;
      water.side = THREE.DoubleSide;
      water.forceSinglePass = true;
      water.roughnessNode = mix(float(0.20), float(0.38), smoothstep(90, 900, viewDistance));
      const backlight = pow(max(dot(view.negate(), this.sun), 0), this.sssPower);
      const scatter = this.trans.mul(crest).mul(backlight).mul(this.sssStrength).mul(0.18);
      water.emissiveNode = sky.mul(fresnel).mul(0.8)
        .add(this.sunColor.mul(glint).mul(fresnel.add(0.15))).add(scatter);
    }
    const geometry = clipmapGeometry(32, 7, 1);
    geometry.computeVertexNormals();
    this.surface = new THREE.Mesh(geometry, water);
    this.surface.name = 'Spectral ocean';
    this.surface.renderOrder = -10;
    this.surface.frustumCulled = false;

    const dir = positionWorld.sub(cameraPosition).normalize();
    const mu = clamp(dot(dir, this.sun), 0, 1);
    const skyBase = mix(this.horizon, this.zenith, smoothstep(-0.02, 0.72, dir.y));
    const cloudPos = vec2(dir.x, dir.z).div(max(dir.y, 0.06)).mul(1.45)
      .add(vec2(this.clock.mul(0.006), 0));
    const cloudNoise = cloudFractal(cloudPos);
    const clouds = smoothstep(float(0.65).sub(this.cover.mul(0.7)), float(0.90).sub(this.cover.mul(0.7)), cloudNoise)
      .mul(smoothstep(0.025, 0.17, dir.y));
    const cloudLight = mix(color('#91a6bf'), this.sunColor.mul(1.35), pow(mu, 4).mul(0.65).add(0.25));
    const skyCol = mix(skyBase, cloudLight, clouds.mul(0.92))
      .add(this.sunColor.mul(pow(mu, 35)).mul(0.22))
      .add(this.sunColor.mul(smoothstep(0.99955, 0.9999, mu)).mul(3));
    const skyMaterial = new MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    skyMaterial.colorNode = skyCol;
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(18000, 32, 16), skyMaterial);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    this.photoSky = null;
    if (this.realistic && photography?.available.sky) {
      const photoMaterial = new MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false });
      photoMaterial.colorNode = texture(photography.sky, equirectUV(photoDirection(dir, this.photoRotation))).rgb;
      this.photoSky = new THREE.Mesh(this.sky.geometry, photoMaterial);
      this.photoSky.frustumCulled = false;
      this.photoSky.renderOrder = -100;
      this.photoSky.visible = false;
    }
    this.group = new THREE.Group();
    this.group.add(this.surface, this.sky);
    if (this.photoSky) this.group.add(this.photoSky);
    this.floor = null;
    if (this.realistic) {
      const floorMaterial = new MeshBasicNodeMaterial({ fog: false, toneMapped: false });
      floorMaterial.colorNode = this.deep;
      const floorGeometry = new THREE.PlaneGeometry(320, 320);
      floorGeometry.rotateX(-Math.PI / 2);
      this.floor = new THREE.Mesh(floorGeometry, floorMaterial);
      this.group.add(this.floor);
    }
  }

  get activeSky() { return this.photoSky?.visible ? this.photoSky : this.sky; }

  setLook(params) {
    this.refraction?.setLook(params);
    const coefficients = params.color.absorptionCoefficients;
    if (coefficients) this.waterAbsorption.value.set(...coefficients.map(v => Math.max(0, v)));
    const t = params.sky.timeOfDay;
    const y = Math.sin((t - 6) / 12 * Math.PI);
    const horizontal = Math.sqrt(Math.max(0, 1 - y * y));
    this.sun.value.set(horizontal * Math.sin(2.75), y, horizontal * Math.cos(2.75)).normalize();
    if (this.realistic && this.photography) {
      this.photography.setSun(this.sun.value, params.sky.cloudCoverage);
      this.photoRotation.value.copy(this.photography.rotation.value);
      this.photoStrength.value = this.photography.strength.value;
      if (this.photoSky) {
        this.photoSky.visible = this.photoStrength.value > 0;
        this.sky.visible = !this.photoSky.visible;
      }
    }
    const day = THREE.MathUtils.smoothstep(y, -0.15, 0.25);
    const warm = 1 - THREE.MathUtils.smoothstep(y, 0.02, 0.35);
    this.horizon.value.set('#5b7194').lerp(new THREE.Color('#b8dbe9').lerp(new THREE.Color('#efab78'), warm), day);
    if (this.realistic && this.photoStrength.value > 0) this.horizon.value.setRGB(...skyMetadata.horizon);
    this.zenith.value.set('#182641').lerp(new THREE.Color('#4280b9').lerp(new THREE.Color('#766d95'), warm), day);
    this.sunColor.value.set('#f9e3b6').lerp(new THREE.Color('#ff8c46'), warm).multiplyScalar(params.sun.intensity);
    this.deep.value.set(params.color.waterColor);
    this.trans.value.set(params.color.transmissionColor);
    this.absorption.value.set(params.color.absorptionColor);
    this.depth.value = params.color.depth;
    this.fresnelF0.value = ((params.fresnel.iorRatio - 1) / (params.fresnel.iorRatio + 1)) ** 2;
    this.sssStrength.value = params.sss.intensity;
    this.sssPower.value = params.sss.power;
    this.foamGain.value = params.foam.enabled ? params.foam.crestStrength / 2 : 0;
    this.foamThreshold.value = params.foam.threshold;
    this.cover.value = params.sky.cloudCoverage;
    this.rain.value = params.weather.rainEnabled
      ? params.weather.rain : 0;
    this.wind.value.set(Math.cos(params.waves.windDirection), Math.sin(params.waves.windDirection));
  }

  update(camera, time) {
    const [x, z] = snapCamera(camera.position.x, camera.position.z, 1);
    this.origin.value.set(x, z);
    this.surface.position.set(x, 0, z);
    this.sky.position.copy(camera.position);
    this.photoSky?.position.copy(camera.position);
    this.floor?.position.set(camera.position.x, -18, camera.position.z);
    this.clock.value = time;
    this.sim.cascades.forEach((c, i) => { this.normalNodes[i].value = c.normals[c.current]; });
  }

  dispose() {
    this.surface.geometry.dispose(); this.surface.material.dispose();
    this.sky.geometry.dispose(); this.sky.material.dispose(); this.photoSky?.material.dispose(); this.detail.dispose();
    this.floor?.geometry.dispose(); this.floor?.material.dispose();
  }
}

/** A small instanced plume provides the distant vessel's smoke on both backends. */
export class GpuSmoke {
  constructor() {
    this.time = uniform(0);
    const count = 64;
    const phase = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    const geometry = new THREE.SphereGeometry(1, 6, 4);
    for (let i = 0; i < count; i++) phase.setX(i, i / count);
    geometry.setAttribute('aPhase', phase);
    const t = fract(this.time.mul(0.035).add(attribute('aPhase', 'float')));
    const material = new MeshBasicNodeMaterial({ color: 0x35383b, transparent: true, depthWrite: false });
    // positionLocal already includes the instance transform. Build from the
    // original sphere vertices so scaling cannot move the plume's origin.
    material.positionNode = positionGeometry.mul(t.mul(3.8).add(0.12))
      .add(vec3(95, 0, -570))
      .add(vec3(t.mul(t).mul(-13), t.mul(30).add(4.7), cos(attribute('aPhase', 'float').mul(42)).mul(t).mul(3).add(2.6)));
    material.opacityNode = sin(t.mul(Math.PI)).mul(0.12);
    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.mesh.frustumCulled = false;
  }
  update(time) { this.time.value = time; }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

/** Ballistic droplets are animated in the vertex stage from pooled spawn data. */
export class GpuSpray {
  constructor(capacity = 256) {
    this.anchor = new THREE.Vector3();
    this.capacity = capacity;
    this.activeCapacity = capacity;
    this.cursor = 0;
    this.carry = 0;
    this.landing = 0;
    this.time = uniform(0);
    this.size = uniform(1);
    this.birth = new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(-100), 1);
    this.life = new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1);
    this.velocity = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.spawnPosition = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    const geometry = new THREE.SphereGeometry(0.06, 5, 3);
    geometry.setAttribute('aBirth', this.birth);
    geometry.setAttribute('aLife', this.life);
    geometry.setAttribute('aVelocity', this.velocity);
    geometry.setAttribute('aSpawn', this.spawnPosition);
    const age = clamp(this.time.sub(attribute('aBirth', 'float')), 0, 2);
    const life = attribute('aLife', 'float');
    const fade = float(1).sub(smoothstep(0.35, 1, age.div(life)));
    const material = new MeshBasicNodeMaterial({ color: 0xe0efee, transparent: true, depthWrite: false });
    material.positionNode = positionGeometry.mul(fade).mul(this.size).add(attribute('aSpawn', 'vec3'))
      .add(attribute('aVelocity', 'vec3').mul(age))
      .add(vec3(0, age.mul(age).mul(-4.905), 0));
    material.opacityNode = fade.mul(0.75);
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.seed = 31415;
  }
  random() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 4294967296; }
  spawn(x, y, z, vx, vy, vz, time, life) {
    const i = this.cursor++ % this.activeCapacity;
    this.spawnPosition.setXYZ(i, x, y, z);
    this.birth.setX(i, time);
    this.life.setX(i, life);
    this.velocity.setXYZ(i, vx, vy, vz);
  }
  /** Reuse the spray pool for a fish breaking the surface. */
  splash(x, y, z, time, kind) {
    const count = kind === 2 ? 12 : 8;
    for (let j = 0; j < count; j++) {
      const a = this.random() * Math.PI * 2, speed = 0.4 + this.random() * 1.4;
      this.spawn(x, y + 0.06, z, Math.cos(a) * speed, 1.2 + this.random() * 2.4,
        Math.sin(a) * speed, time, 0.35 + this.random() * 0.4);
    }
    this.spawnPosition.needsUpdate = this.birth.needsUpdate = this.life.needsUpdate = this.velocity.needsUpdate = true;
  }
  update(dt, time, ship, water, visible, quality = 'ultra', options = {}, emitBow = true) {
    this.activeCapacity = Math.min(this.capacity, (PARTICLE_BUDGETS[quality] || PARTICLE_BUDGETS.low).spray);
    this.mesh.count = this.activeCapacity;
    this.mesh.visible = visible;
    this.time.value = time;
    this.size.value = options.size ?? 1;
    if (!visible) { this.landing = ship.physics.landingSequence; return; }
    let changed = false;
    const speed = Math.abs(ship.speed), s = Math.sin(ship.heading), c = Math.cos(ship.heading);
    if (emitBow && !ship.physics.airborne && speed > 3) {
      this.carry += dt * Math.min(this.activeCapacity / 0.8, Math.min(70, speed * 3) * (options.density ?? 1));
      const count = Math.floor(this.carry);
      this.carry -= count;
      const y = water.heightAt(ship.position.x, ship.position.z) + 0.12;
      for (let j = 0; j < count; j++) {
        const side = this.random() < 0.5 ? -1 : 1, out = 1 + this.random() * 3;
        const along = ship.length * (0.20 + this.random() * 0.22);
        if (ship.modelKind === 'reference') {
          placeVisualAnchor(this.anchor, ship, REFERENCE_BOAT_ANCHORS.bowSpray, side * 0.32, this.random() * 0.5);
          this.spawn(this.anchor.x, water.heightAt(this.anchor.x, this.anchor.z) + 0.12, this.anchor.z,
            c * side * out + s * 1.5, 0.8 + this.random() * 2.8, -s * side * out + c * 1.5, time, 0.3 + this.random() * 0.5);
          continue;
        }
        this.spawn(ship.position.x - s * along + c * side * ship.beam * 0.42, y,
          ship.position.z - c * along - s * side * ship.beam * 0.42,
          c * side * out + s * 1.5, 0.8 + this.random() * 2.8, -s * side * out + c * 1.5, time, 0.3 + this.random() * 0.5);
      }
      changed = count > 0;
    }
    if (this.landing !== ship.physics.landingSequence) {
      this.landing = ship.physics.landingSequence;
      const impact = Math.min(14, ship.physics.lastLandingImpact);
      const drops = Math.min(this.activeCapacity, Math.round(impact * 11 * (options.density ?? 1)));
      for (let j = 0; j < drops; j++) {
        const a = this.random() * Math.PI * 2, v = 1 + this.random() * impact * 0.4;
        this.spawn(ship.position.x, ship.position.y + 0.12, ship.position.z,
          Math.cos(a) * v, 1 + this.random() * impact * 0.6, Math.sin(a) * v, time, 0.6 + this.random() * 0.7);
      }
      changed = true;
    }
    if (changed) this.spawnPosition.needsUpdate = this.birth.needsUpdate = this.life.needsUpdate = this.velocity.needsUpdate = true;
  }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

/** Surface foam uses instanced quads; birth time and fading are evaluated on the GPU. */
export class GpuFoamTrail {
  constructor(capacity = 1400) {
    this.capacity = capacity;
    this.cursor = 0;
    this.carry = 0;
    this.seed = 2911;
    this.time = uniform(0);
    this.birth = new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(-100), 1);
    this.life = new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1);
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.rotateX(-Math.PI / 2);
    geometry.setAttribute('aBirth', this.birth);
    geometry.setAttribute('aLife', this.life);
    const n = 64, data = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      const r = Math.hypot((x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1);
      const noise = (Math.sin(x * 1.8 + Math.cos(y * 0.7) * 3) * Math.cos(y * 1.4 + x * 0.5) + 1) * 0.5;
      data[i] = data[i+1] = data[i+2] = 255;
      data[i+3] = Math.round(255 * Math.max(0, 1 - r) * (0.5 + 0.5 * noise));
    }
    this.map = new THREE.DataTexture(data, n, n);
    this.map.needsUpdate = true;
    this.map.magFilter = this.map.minFilter = THREE.LinearFilter;
    const age = this.time.sub(attribute('aBirth', 'float')).div(attribute('aLife', 'float'));
    const fade = float(1).sub(smoothstep(0.15, 1, age));
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, color: 0xcce2df });
    material.opacityNode = texture(this.map, uv()).a.mul(fade).mul(0.85);
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.matrix = new THREE.Matrix4();
    this.position = new THREE.Vector3();
    this.anchor = new THREE.Vector3();
    this.scale = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this.hide = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < capacity; i++) this.mesh.setMatrixAt(i, this.hide);
    const debugGeometry = new THREE.RingGeometry(0.36, 0.43, 10);
    debugGeometry.rotateX(-Math.PI / 2);
    debugGeometry.setAttribute('aBirth', this.birth);
    debugGeometry.setAttribute('aLife', this.life);
    const debugMaterial = new MeshBasicNodeMaterial({ color: 0x45e6ff, transparent: true, depthWrite: false });
    debugMaterial.opacityNode = fade.mul(0.8);
    this.debug = new THREE.InstancedMesh(debugGeometry, debugMaterial, capacity);
    this.debug.instanceMatrix = this.mesh.instanceMatrix;
    this.debug.frustumCulled = false;
    this.debug.visible = false;
    this.debugEnabled = false;
    const rippleGeometry = new THREE.RingGeometry(0.88, 1, 32);
    rippleGeometry.rotateX(-Math.PI / 2);
    this.rippleBirth = new THREE.InstancedBufferAttribute(new Float32Array(32).fill(-100), 1);
    rippleGeometry.setAttribute('aRippleBirth', this.rippleBirth);
    const rippleMaterial = new MeshBasicNodeMaterial({ color: 0xd0eae4, transparent: true, depthWrite: false });
    const rippleAge = this.time.sub(attribute('aRippleBirth', 'float'));
    rippleMaterial.opacityNode = float(1).sub(smoothstep(0.1, 1.4, rippleAge)).mul(0.45);
    this.ripples = new THREE.InstancedMesh(rippleGeometry, rippleMaterial, 32);
    this.ripples.frustumCulled = false;
    this.ripples.renderOrder = 3;
    this.ripples.visible = false;
    this.ripplePositions = new Float32Array(32 * 3);
    this.rippleCursor = 0;
    this.ripples.count = 0;
  }
  setDebug(enabled) { this.debugEnabled = enabled; }
  random() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 4294967296; }
  splash(x, y, z, time) {
    const i = this.rippleCursor++ % 32, k = i * 3;
    this.ripplePositions[k] = x; this.ripplePositions[k + 1] = y + 0.08; this.ripplePositions[k + 2] = z;
    this.rippleBirth.setX(i, time);
    this.ripples.count = Math.min(32, Math.max(this.ripples.count, i + 1));
    this.ripples.visible = true;
    this.position.set(x, y + 0.08, z);
    this.scale.set(0.08, 1, 0.08);
    this.ripples.setMatrixAt(i, this.matrix.compose(this.position, this.rotation, this.scale));
    this.ripples.instanceMatrix.needsUpdate = true;
    this.rippleBirth.needsUpdate = true;
  }
  update(dt, time, ship, sampler, visible, quality = 'ultra') {
    const capacity = Math.min(this.capacity, (PARTICLE_BUDGETS[quality] || PARTICLE_BUDGETS.low).foam);
    this.mesh.count = capacity;
    this.debug.count = capacity;
    this.debug.visible = this.debugEnabled && visible;
    this.mesh.visible = visible;
    this.time.value = time;
    if (this.ripples.count) {
      let active = false;
      for (let i = 0; i < this.ripples.count; i++) {
        const age = time - this.rippleBirth.getX(i), k = i * 3;
        if (age < 0 || age >= 1.4) { this.ripples.setMatrixAt(i, this.hide); continue; }
        active = true;
        const radius = 0.08 + age * 1.05;
        this.position.set(this.ripplePositions[k], this.ripplePositions[k + 1], this.ripplePositions[k + 2]);
        this.scale.set(radius, 1, radius);
        this.matrix.compose(this.position, this.rotation, this.scale);
        this.ripples.setMatrixAt(i, this.matrix);
      }
      this.ripples.visible = active;
      this.ripples.instanceMatrix.needsUpdate = true;
    }
    if (!visible || ship.physics.airborne || Math.abs(ship.speed) < 2) return;
    this.carry += dt * Math.min(capacity / 20, Math.abs(ship.speed) * 4);
    const count = Math.floor(this.carry);
    this.carry -= count;
    if (!count) return;
    const fx = -Math.sin(ship.heading), fz = -Math.cos(ship.heading);
    const rx = Math.cos(ship.heading), rz = -Math.sin(ship.heading);
    for (let j = 0; j < count; j++) {
      const i = this.cursor++ % capacity;
      const aft = -ship.length * (0.48 + this.random() * 0.26);
      const side = (this.random() < 0.5 ? -1 : 1) * ship.beam * (0.1 + this.random() * 0.4);
      let x = ship.position.x + fx * aft + rx * side, z = ship.position.z + fz * aft + rz * side;
      if (ship.modelKind === 'reference') {
        const anchor = REFERENCE_BOAT_ANCHORS.wash[side < 0 ? 0 : 1];
        placeVisualAnchor(this.anchor, ship, anchor, (this.random() - 0.5) * 0.8, this.random() * 2);
        x = this.anchor.x; z = this.anchor.z;
      }
      this.position.set(x, sampler.heightAt(x, z) + 0.08, z);
      const size = 0.45 + this.random() * 0.9;
      this.scale.set(size, 1, size * (0.8 + this.random() * 0.8));
      this.matrix.compose(this.position, this.rotation, this.scale);
      this.mesh.setMatrixAt(i, this.matrix);
      this.birth.setX(i, time);
      this.life.setX(i, 10 + this.random() * 10);
    }
    this.mesh.instanceMatrix.needsUpdate = this.birth.needsUpdate = this.life.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.map.dispose();
    this.debug.geometry.dispose(); this.debug.material.dispose();
    this.ripples.geometry.dispose(); this.ripples.material.dispose(); this.ripples.dispose();
  }
}
