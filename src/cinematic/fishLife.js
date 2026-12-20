import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  If, Fn, attribute, cameraPosition, color, cos, dot, exp, float, floor, fract, length,
  max, mix, normalMap, normalWorldGeometry, positionGeometry, positionLocal, positionWorld,
  screenCoordinate, sin, smoothstep, texture, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { FishBehavior, FISH_BUDGETS, FISH_CAPACITY, FISH_EVENT_CAPACITY } from './fishBehavior';
import { RING_LAYOUT, BOOST_PAD_LAYOUT } from '../fft/app/activities';
import { RAMP_LENGTH, RAMP_WIDTH } from '../fft/app/rampSurface';
import { makeGltfLoader } from '../fft/app/assets/shipLoader';

const FAMILIES = ['FishStreamlined', 'FishReef', 'FishSlender'];
const TILE_INSET = 8 / 512;

function pixel(r, g, b, a, srgb = false) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Sun-projected, moving light bands shared by the fish and the seabed. */
function causticLight(p, sun, time, layers) {
  return Fn(() => {
    const light = float(0).toVar();
    If(layers.greaterThan(0.5), () => {
      const q = p.xz.sub(sun.xz.mul(p.y.div(max(sun.y, 0.25))));
      const a = sin(q.x.mul(1.65).add(sin(q.y.mul(1.24).add(time.mul(0.72)))))
        .add(cos(q.y.mul(1.72).sub(sin(q.x.mul(0.95).sub(time.mul(0.57)))))).abs();
      light.assign(float(1).sub(smoothstep(0.025, 0.24, a)));
      If(layers.greaterThan(1.5), () => {
        const b = sin(q.x.mul(2.3).add(q.y.mul(0.7)).sub(time.mul(0.68)))
          .add(cos(q.y.mul(2.4).sub(q.x.mul(0.6)).add(time.mul(0.43)))).abs();
        light.assign(light.mul(0.7).add(float(1).sub(smoothstep(0.035, 0.22, b)).mul(0.5)));
      });
    });
    return light.mul(max(sun.y, 0)).mul(exp(p.y.min(0).mul(0.07)));
  })();
}

function fishMaterial(base, normal, sun, time, layers, absorption) {
  const a = attribute('aFishA', 'vec4'); // phase, speed, species, tint
  const b = attribute('aFishB', 'vec4'); // depth, heading, size, state
  const tile = vec2(a.z.mod(3), floor(a.z.div(3)));
  const atlasUV = tile.add(uv().mul(1 - 2 * TILE_INSET).add(TILE_INSET)).div(vec2(3, 2));
  const material = new MeshStandardNodeMaterial({ metalness: 0.28, side: THREE.DoubleSide });
  // positionLocal already contains the instance transform. Bend along the
  // transformed side axis so every fish swims in its own heading.
  const tail = float(1).sub(smoothstep(-0.5, 0.22, positionGeometry.x));
  const wave = sin(positionGeometry.x.mul(10).sub(time.mul(a.y.mul(3).add(3))).add(a.x));
  const side = vec3(cos(b.y), 0, sin(b.y).negate());
  material.positionNode = positionLocal.add(side.mul(wave).mul(tail).mul(b.z).mul(0.12));
  const body = texture(base, atlasUV).rgb.mul(mix(0.76, 1.18, a.w));
  const trans = exp(absorption.mul(b.x.mul(-0.22)));
  material.colorNode = body.mul(trans).add(color('#368a94').mul(float(1).sub(trans)).mul(0.25));
  const scales = texture(normal, atlasUV);
  material.normalNode = normalMap(scales.rgb, vec2(0.22));
  material.roughnessNode = mix(0.2, 0.52, scales.a);
  const caustic = causticLight(positionWorld, sun, time, layers);
  const view = cameraPosition.sub(positionWorld).normalize();
  const rim = float(1).sub(dot(normalWorldGeometry, view).abs()).pow(3);
  material.emissiveNode = body.mul(caustic).mul(0.9)
    .add(color('#a8e4df').mul(rim).mul(max(sun.y, 0)).mul(0.14));
  // Opaque, screen-door fade writes depth so refraction sees submerged fish.
  const fade = float(1).sub(smoothstep(2, 10, b.x));
  const noise = fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715)))));
  material.maskNode = fade.greaterThan(noise);
  return material;
}

function seabed(sun, time, layers, origin) {
  const geometry = new THREE.PlaneGeometry(240, 240, 40, 40);
  geometry.rotateX(-Math.PI / 2);
  const material = new MeshStandardNodeMaterial({ roughness: 0.95 });
  const p = positionGeometry.xz.add(origin);
  const roll = sin(p.x.mul(0.11)).mul(0.8).add(cos(p.y.mul(0.09).add(p.x.mul(0.04))).mul(0.7));
  const edge = smoothstep(78, 115, length(positionGeometry.xz));
  material.positionNode = vec3(positionGeometry.x, roll.sub(11).sub(edge.mul(25)), positionGeometry.z);
  const sand = mix(color('#81795f'), color('#b1a487'),
    sin(positionWorld.x.mul(1.4).add(sin(positionWorld.z.mul(0.8)))).mul(0.5).add(0.5));
  material.colorNode = sand;
  material.emissiveNode = color('#b7d5ac').mul(causticLight(positionWorld, sun, time, layers)).mul(0.58);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Near boat seabed';
  mesh.frustumCulled = false;
  return mesh;
}

/** One draw of soft, crossed light sheets, drawn before the water surface. */
function shafts(sun, time) {
  const positions = [], uvs = [], indices = [];
  for (let i = 0; i < 12; i++) {
    const angle = i * 2.39996, radius = 8 + (i % 5) * 8;
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
    for (let cross = 0; cross < 2; cross++) {
      const a = angle + cross * Math.PI / 2, dx = Math.cos(a) * (0.8 + i % 3 * 0.4);
      const dz = Math.sin(a) * (0.8 + i % 3 * 0.4), j = positions.length / 3;
      positions.push(x - dx, -0.9, z - dz, x + dx, -0.9, z + dz,
        x - dx, -8, z - dz, x + dx, -8, z + dz);
      uvs.push(0, 1, 1, 1, 0, 0, 1, 0);
      indices.push(j, j + 2, j + 1, j + 1, j + 2, j + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const material = new MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  });
  const shift = sun.xz.div(max(sun.y, 0.25)).mul(positionGeometry.y.add(0.9));
  material.positionNode = vec3(positionGeometry.x.add(shift.x), positionGeometry.y, positionGeometry.z.add(shift.y));
  material.colorNode = color('#b3e9df');
  material.opacityNode = sin(uv().x.mul(Math.PI)).pow(2).mul(sin(uv().y.mul(Math.PI)))
    .mul(sin(time.mul(0.6).add(positionWorld.x.mul(0.3))).mul(0.12).add(0.88))
    .mul(max(sun.y, 0)).mul(0.032);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Underwater sunlight';
  mesh.renderOrder = -20;
  mesh.frustumCulled = false;
  return mesh;
}

/** Fish, nearby seabed and light sheets. All frame buffers are reused. */
export class FishLife {
  constructor(tier, ramps) {
    this.behavior = new FishBehavior();
    this.group = new THREE.Group();
    this.group.name = 'Underwater life';
    this.enabled = true;
    this.tier = tier;
    this.behavior.setTier(tier);
    this.limit = FISH_BUDGETS[tier].count;
    this.time = uniform(0);
    this.sun = uniform(new THREE.Vector3(0, 1, 0));
    this.absorption = uniform(new THREE.Vector3(0.28, 0.09, 0.055));
    this.layers = uniform(FISH_BUDGETS[tier].caustics);
    this.origin = uniform(new THREE.Vector2());
    this.placeholderColor = pixel(180, 205, 200, 255, true);
    this.placeholderNormal = pixel(128, 128, 255, 128);
    this.base = texture(this.placeholderColor);
    this.normal = texture(this.placeholderNormal);
    this.material = fishMaterial(this.base, this.normal, this.sun, this.time, this.layers, this.absorption);
    this.bed = seabed(this.sun, this.time, this.layers, this.origin);
    this.shafts = shafts(this.sun, this.time);
    this.shafts.visible = tier === 'high' || tier === 'ultra' || tier === 'max';
    this.group.add(this.bed, this.shafts);
    this.meshes = [];
    this.familyCounts = new Uint32Array(3);
    this.culled = 0;
    this.cpuMs = 0;
    this.frame = 0;
    this.slow = 0;
    this.good = 0;
    this.pressure = 0;
    this.drawCalls = 0;
    this.lastEvent = 0;
    this.splashUntil = 0;
    this.focusPoint = new Float32Array(3);
    this.allObstacles = this.makeObstacles(ramps);
    this.nearObstacles = new Float32Array(this.allObstacles.length);
    this.obstacleViews = Array.from({ length: this.allObstacles.length / 3 + 1 },
      (_, i) => this.nearObstacles.subarray(0, i * 3));
    this.obstacles = this.obstacleViews[0];
    this.cellX = this.cellZ = Infinity;
    this.boatX = this.boatZ = this.heading = 0;
    this.water = null;
    this.renderer = null;
    this.variant = null;
    this.requested = null;
    this.version = 0;
    this.textures = [];
  }

  makeObstacles(ramps) {
    const layout = ramps.workerLayout ?? [];
    const all = new Float32Array((layout.length + RING_LAYOUT.length + BOOST_PAD_LAYOUT.length) * 3);
    let n = 0;
    const put = (x, z, r) => { all[n++] = x; all[n++] = z; all[n++] = r; };
    for (const r of layout) put(r.x, r.z, Math.hypot(RAMP_LENGTH / 2, RAMP_WIDTH / 2) + 1);
    for (const r of RING_LAYOUT) put(r.x, r.z, 6);
    for (const p of BOOST_PAD_LAYOUT) put(p.x, p.z, 4);
    return all;
  }

  nearbyObstacles(x, z) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    if (cx === this.cellX && cz === this.cellZ) return;
    this.cellX = cx; this.cellZ = cz;
    let n = 0;
    for (let i = 0; i < this.allObstacles.length; i += 3) {
      const dx = this.allObstacles[i] - (cx + 0.5) * 16, dz = this.allObstacles[i + 1] - (cz + 0.5) * 16;
      const radius = 120 + this.allObstacles[i + 2];
      if (dx * dx + dz * dz > radius * radius) continue;
      this.nearObstacles[n++] = this.allObstacles[i];
      this.nearObstacles[n++] = this.allObstacles[i + 1];
      this.nearObstacles[n++] = this.allObstacles[i + 2];
    }
    this.obstacles = this.obstacleViews[n / 3];
  }

  async warmup(renderer, camera, scene) {
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute('aFishA', new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
    geometry.setAttribute('aFishB', new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
    const mesh = new THREE.InstancedMesh(geometry, this.material, 1);
    mesh.frustumCulled = false;
    try { await renderer.compileAsync(mesh, camera, scene); }
    catch (error) { console.warn('Fish shader warmup failed', error); }
    finally { mesh.dispose(); geometry.dispose(); }
  }

  startLoading(renderer) {
    this.renderer = renderer;
    if (this.enabled) void this.loadAssets();
  }

  async loadAssets() {
    if (!this.renderer) return;
    const variant = this.tier === 'low' || this.tier === 'medium' ? 'low' : 'high';
    if (variant === this.variant) {
      if (this.requested) { this.version++; this.requested = null; }
      return;
    }
    if (variant === this.requested) return;
    const version = ++this.version;
    this.requested = variant;
    let basis;
    const newMeshes = [], maps = [];
    try {
      const { createBasisLoader } = await import('../fft/app/assets/basisLoader');
      basis = createBasisLoader(this.renderer);
      const gltf = await makeGltfLoader().setKTX2Loader(basis).loadAsync('/assets/fish-life-' + variant + '.glb');
      gltf.scene.updateMatrixWorld(true);
      for (let family = 0; family < 3; family++) {
        const source = gltf.scene.getObjectByName(FAMILIES[family]);
        if (!source?.isMesh) throw new Error('Missing fish mesh ' + FAMILIES[family]);
        const geometry = source.geometry.clone().applyMatrix4(source.matrixWorld);
        const a = new THREE.InstancedBufferAttribute(new Float32Array(FISH_CAPACITY * 4), 4);
        const b = new THREE.InstancedBufferAttribute(new Float32Array(FISH_CAPACITY * 4), 4);
        a.setUsage(THREE.DynamicDrawUsage); b.setUsage(THREE.DynamicDrawUsage);
        geometry.setAttribute('aFishA', a); geometry.setAttribute('aFishB', b);
        const mesh = new THREE.InstancedMesh(geometry, this.material, FISH_CAPACITY);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.count = 0; mesh.frustumCulled = false;
        mesh.userData.a = a; mesh.userData.b = b;
        newMeshes.push(mesh);
        if (!family) maps.push(source.material.map, source.material.normalMap);
      }
      gltf.scene.traverse(o => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        if (!maps.includes(o.material.map)) o.material.map?.dispose();
        if (!maps.includes(o.material.normalMap)) o.material.normalMap?.dispose();
        o.material.dispose();
      });
      if (version !== this.version) {
        for (const mesh of newMeshes) { mesh.dispose(); mesh.geometry.dispose(); }
        for (const map of maps) map?.dispose();
        return;
      }
      if (!maps[0] || !maps[1]) throw new Error('Fish atlases missing');
      for (const mesh of this.meshes) { this.group.remove(mesh); mesh.dispose(); mesh.geometry.dispose(); }
      for (const map of this.textures) map.dispose();
      this.base.value = maps[0]; this.normal.value = maps[1];
      this.textures = maps; this.meshes = newMeshes; this.variant = variant;
      for (const mesh of newMeshes) this.group.add(mesh);
    } catch (error) {
      for (const mesh of newMeshes) { mesh.dispose(); mesh.geometry.dispose(); }
      for (const map of maps) map?.dispose();
      if (version === this.version) console.warn('Fish assets could not be loaded', error);
    } finally {
      basis?.dispose();
      if (version === this.version) this.requested = null;
    }
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (this.checkbox) this.checkbox.checked = this.enabled;
    this.group.visible = this.enabled;
    this.lastEvent = this.behavior.eventSerial;
    if (this.enabled) void this.loadAssets();
  }

  setTier(tier) {
    if (tier === this.tier) return;
    this.tier = tier;
    this.behavior.setTier(tier);
    this.limit = FISH_BUDGETS[tier].count;
    this.layers.value = FISH_BUDGETS[tier].caustics;
    this.slow = this.good = this.pressure = 0;
    if (this.enabled) void this.loadAssets();
  }

  update(dt, time, boat, water, ocean, tier, frameMs) {
    this.setTier(tier);
    this.boatX = boat.position.x; this.boatZ = boat.position.z; this.heading = boat.heading;
    this.water = water;
    if (!this.enabled) return;
    const begin = performance.now();
    this.time.value = time;
    this.sun.value.copy(ocean.sun.value);
    this.absorption.value.copy(ocean.refraction?.absorption.value ?? ocean.waterAbsorption.value);
    this.origin.value.set(Math.floor(this.boatX / 24) * 24, Math.floor(this.boatZ / 24) * 24);
    this.bed.position.set(this.origin.value.x, 0, this.origin.value.y);
    this.shafts.position.set(this.origin.value.x, 0, this.origin.value.y);
    this.bed.visible = !ocean.realistic;
    this.shafts.visible = !ocean.realistic && (tier === 'high' || tier === 'ultra' || tier === 'max') && this.sun.value.y > 0.1;
    this.nearbyObstacles(this.boatX, this.boatZ);
    this.behavior.count = this.limit;
    this.behavior.update(dt, time, this.boatX, this.boatZ, this.heading, boat.speed, water, this.obstacles);
    if (this.meshes.length) {
      const counts = this.familyCounts;
      counts.fill(0);
      const f = this.behavior;
      for (let i = 0; i < f.count; i++) {
        if (f.depth[i] >= 10 && f.state[i] === 0) continue;
        const species = f.species[i], family = Math.floor(species / 2), j = counts[family]++;
        const mesh = this.meshes[family], m = mesh.instanceMatrix.array, k = j * 16;
        const h = f.heading[i], pitch = f.pitch[i], size = f.size[i];
        const sh = Math.sin(h), ch = Math.cos(h), sp = Math.sin(pitch), cp = Math.cos(pitch);
        m[k] = -sh * cp * size; m[k + 1] = sp * size; m[k + 2] = -ch * cp * size; m[k + 3] = 0;
        m[k + 4] = sh * sp * size; m[k + 5] = cp * size; m[k + 6] = ch * sp * size; m[k + 7] = 0;
        m[k + 8] = ch * size; m[k + 9] = 0; m[k + 10] = -sh * size; m[k + 11] = 0;
        m[k + 12] = f.positions[i * 3]; m[k + 13] = f.positions[i * 3 + 1]; m[k + 14] = f.positions[i * 3 + 2]; m[k + 15] = 1;
        mesh.userData.a.setXYZW(j, f.phase[i], f.speed[i], species, f.tint[i]);
        mesh.userData.b.setXYZW(j, f.depth[i], h, size, f.state[i]);
      }
      this.drawCalls = 0; this.culled = 0;
      for (let i = 0; i < 3; i++) {
        const mesh = this.meshes[i];
        mesh.count = counts[i]; mesh.visible = counts[i] > 0;
        if (mesh.visible) this.drawCalls++;
        this.culled += counts[i];
        mesh.instanceMatrix.needsUpdate = mesh.userData.a.needsUpdate = mesh.userData.b.needsUpdate = true;
      }
    }
    const ms = performance.now() - begin;
    this.cpuMs += (ms - this.cpuMs) * 0.08;
    // Reduce fish first. Use frame pressure as a proxy for GPU pressure.
    this.pressure += (frameMs - this.pressure) * 0.08;
    if (this.cpuMs > 0.5 || this.pressure > 18.5) { this.slow++; this.good = 0; }
    else { this.good++; this.slow = 0; }
    const budget = FISH_BUDGETS[tier];
    if (this.slow >= 45) {
      if (this.limit > Math.ceil(budget.count * 0.25)) this.limit = Math.max(Math.ceil(budget.count * 0.25), Math.floor(this.limit * 0.8));
      else this.layers.value = Math.max(0, this.layers.value - 1);
      this.slow = 0;
    }
    if (this.good >= 600) {
      if (this.layers.value < budget.caustics) this.layers.value++;
      else this.limit = Math.min(budget.count, this.limit + Math.max(1, Math.floor(budget.count * 0.1)));
      this.good = 0;
    }
  }

  canShed() {
    return this.enabled && (this.limit > Math.ceil(FISH_BUDGETS[this.tier].count * 0.25) || this.layers.value > 0);
  }

  consumeSplashes(spray, foam) {
    const f = this.behavior;
    if (!this.enabled) { this.lastEvent = f.eventSerial; return; }
    if (this.lastEvent < f.eventSerial - FISH_EVENT_CAPACITY) this.lastEvent = f.eventSerial - FISH_EVENT_CAPACITY;
    while (this.lastEvent < f.eventSerial) {
      const i = this.lastEvent++ % FISH_EVENT_CAPACITY;
      this.splashUntil = Math.max(this.splashUntil, f.eventTime[i] + 0.8);
      spray?.splash(f.eventX[i], f.eventY[i], f.eventZ[i], f.eventTime[i], f.eventKind[i]);
      foam.splash(f.eventX[i], f.eventY[i], f.eventZ[i], f.eventTime[i]);
    }
  }

  recentSplash(time) { return time < this.splashUntil; }

  triggerJump() {
    if (!this.enabled || !this.water) return null;
    const f = this.behavior;
    if (!f.triggerJumpNear(this.time.value, this.boatX, this.boatZ, this.heading, this.water, this.obstacles)) return null;
    const i = (f.eventSerial - 1) % FISH_EVENT_CAPACITY;
    return [f.eventX[i], f.eventY[i] + 1.5, f.eventZ[i]];
  }

  stats() {
    let focus = null;
    if (this.enabled && this.behavior.focus(this.focusPoint, this.boatX, this.boatZ, this.heading)) focus = Array.from(this.focusPoint);
    return { enabled: this.enabled, count: this.enabled ? this.culled : 0,
      drawCalls: this.enabled ? this.drawCalls : 0, cpuMs: this.enabled ? this.cpuMs : 0,
      gpuMs: null, causticLayers: this.layers.value, limit: this.limit, focus,
      effectDrawCalls: this.enabled ? 1 + Number(this.shafts.visible) : 0, loaded: !!this.variant };
  }

  mountPanel(gui) {
    const body = gui.el.querySelector('.panel-body');
    const row = document.createElement('label');
    row.className = 'toggle-row';
    row.innerHTML = '<span class="label">Underwater fish</span>';
    this.checkbox = document.createElement('input');
    this.checkbox.type = 'checkbox'; this.checkbox.className = 'toggle'; this.checkbox.dataset.testid = 'fish';
    this.checkbox.checked = this.enabled;
    this.checkbox.addEventListener('change', () => this.setEnabled(this.checkbox.checked));
    row.appendChild(this.checkbox); body?.appendChild(row);
    this.panelStats = document.createElement('div');
    this.panelStats.className = 'fish-stats'; this.panelStats.dataset.testid = 'fish-stats';
    body?.appendChild(this.panelStats);
  }

  paintPanel() {
    if (!this.panelStats || this.frame++ % 30 !== 0) return;
    this.panelStats.textContent = this.enabled
      ? 'Fish: ' + this.culled + ' · ' + this.drawCalls + ' draws · CPU ' + this.cpuMs.toFixed(2) + ' ms · GPU n/a'
      : 'Fish: off';
  }

  dispose() {
    this.version++;
    for (const mesh of this.meshes) { mesh.dispose(); mesh.geometry.dispose(); }
    for (const map of this.textures) map.dispose();
    this.placeholderColor.dispose(); this.placeholderNormal.dispose();
    this.material.dispose(); this.bed.geometry.dispose(); this.bed.material.dispose();
    this.shafts.geometry.dispose(); this.shafts.material.dispose();
  }
}
