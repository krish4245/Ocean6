import * as THREE from "three";
import type { RampPlacement } from "../rampSurface";
import { RAMP_LENGTH, RAMP_WIDTH } from "../rampSurface";
import { BOOST_PAD_LAYOUT, RING_LAYOUT } from "../activities";
import type { QualityTier } from "../../core/params";

interface WaterHeight { heightAt(x: number, z: number): number }
interface BoatPosition { position: THREE.Vector3; heading: number; speed?: number }
type Point = readonly [number, number, number];

/** Builds small, shaded meshes in metres, facing local -Z. */
class WildlifeGeometry {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];
  private readonly color = new THREE.Color();

  vertex(x: number, y: number, z: number, tint: THREE.Color): number {
    const index = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.colors.push(tint.r, tint.g, tint.b);
    return index;
  }

  loft(rows: readonly (readonly [number, number, number, number])[], back: number, belly: number): void {
    const dark = new THREE.Color(back), light = new THREE.Color(belly), sides = 12;
    const start = this.positions.length / 3;
    for (const [z, y, width, height] of rows) {
      for (let j = 0; j < sides; j++) {
        const a = j * Math.PI * 2 / sides, s = Math.sin(a);
        this.color.copy(light).lerp(dark, THREE.MathUtils.smoothstep(s, -0.75, 0.65));
        this.vertex(Math.cos(a) * width, y + s * height, z, this.color);
      }
    }
    for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < sides; j++) {
      const a = start + i * sides + j, b = start + i * sides + (j + 1) % sides;
      this.indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }

  /** A thin solid fin with a raised center ridge. */
  fin(points: readonly Point[], tint: number, thickness: number): void {
    const c = new THREE.Color(tint);
    let x = 0, y = 0, z = 0;
    for (const p of points) { x += p[0]; y += p[1]; z += p[2]; }
    x /= points.length; y /= points.length; z /= points.length;
    const front = this.vertex(x + thickness, y, z, c), back = this.vertex(x - thickness, y, z, c);
    const rim = points.map(p => this.vertex(p[0], p[1], p[2], c));
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i]!, b = rim[(i + 1) % rim.length]!;
      this.indices.push(front, a, b, back, b, a);
    }
  }

  finish(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(this.indices);
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    return geometry;
  }
}

function sharkGeometry(): THREE.BufferGeometry {
  const g = new WildlifeGeometry();
  g.loft([
    [-1.65, -0.42, 0.02, 0.03], [-1.35, -0.40, 0.27, 0.22], [-0.8, -0.39, 0.41, 0.31],
    [0, -0.40, 0.42, 0.32], [0.8, -0.43, 0.28, 0.23], [1.45, -0.45, 0.12, 0.14],
    [1.8, -0.46, 0.04, 0.08],
  ], 0x526d7c, 0x9baeb2);
  g.fin([[0, -0.20, -0.85], [0, 0.12, -0.68], [0, 0.50, -0.32], [0, 0.81, 0.12],
    [0, 0.98, 0.56], [0, 0.72, 0.52], [0, 0.35, 0.47], [0, -0.20, 0.72]], 0x3d5665, 0.13);
  g.fin([[0, -0.43, 1.62], [0, -0.03, 1.90], [0, 0.24, 2.13], [0, -0.16, 2.02],
    [0, -0.42, 1.83], [0, -0.80, 2.04], [0, -0.66, 1.72]], 0x526d7c, 0.06);
  return g.finish();
}

function fishGeometry(tail: boolean): THREE.BufferGeometry {
  const g = new WildlifeGeometry();
  if (tail) {
    g.fin([[0, 0.04, -0.04], [0, 0.23, 0.27], [0, 0.03, 0.18], [0, -0.02, 0.18],
      [0, -0.21, 0.27], [0, -0.04, -0.04]], 0x79969e, 0.025);
  } else {
    g.loft([
      [-0.55, 0, 0.015, 0.02], [-0.48, 0, 0.10, 0.12], [-0.31, 0, 0.16, 0.20],
      [-0.08, 0, 0.18, 0.23], [0.16, 0, 0.14, 0.18], [0.34, 0, 0.065, 0.08], [0.40, 0, 0.035, 0.05],
    ], 0x397b8a, 0xd6e4df);
    g.fin([[0, 0.14, -0.25], [0, 0.37, -0.12], [0, 0.24, 0.07], [0, 0.13, 0.19]], 0x668f98, 0.025);
    for (const side of [-1, 1]) {
      g.fin([[side * 0.12, 0, -0.28], [side * 0.33, -0.12, 0.05],
        [side * 0.14, -0.06, 0.03]], 0x9cb8b8, 0.008);
    }
  }
  return g.finish();
}

function wakeGeometry(): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  for (const side of [-1, 1]) {
    const start = positions.length / 3;
    for (let i = 0; i <= 12; i++) {
      const t = i / 12, x = side * (0.22 + 1.12 * t), z = -0.54 + 5.1 * t;
      const width = 0.07 * Math.sin(Math.PI * t) + 0.012;
      const alpha = Math.sin(Math.PI * t) * (1 - t * 0.65);
      positions.push(x - width, 0.045, z, x + width, 0.045, z);
      colors.push(0.70, 0.88, 0.88, alpha, 0.70, 0.88, 0.88, alpha);
      if (i < 12) { const a = start + i * 2; indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));
  return geometry;
}

interface FinRoute {
  x: number; z: number; fx: number; fz: number; phase: number; radius: number; depth: number;
  rate: number; scale: number; age: number; sinking: number; pitch: number; roll: number;
}
interface Jump {
  x: number; z: number; vx: number; vz: number; age: number; delay: number;
  duration: number; peak: number; scale: number; active: boolean; launched: boolean;
}
interface Splash { x: number; y: number; z: number; age: number; seed: number }
interface School {
  x: number; z: number; fx: number; fz: number; phase: number; age: number; sinking: number;
}
interface SurfaceFish {
  side: number; forward: number; phase: number; scale: number; depth: number; surface: number; target: number;
}

/** Surface encounters stay visible on both modern and original renderers. */
export class SurfaceWildlife {
  readonly group = new THREE.Group();
  private readonly fins: THREE.InstancedMesh;
  private readonly wakes: THREE.InstancedMesh;
  private readonly fish: THREE.InstancedMesh;
  private readonly tails: THREE.InstancedMesh;
  private readonly rings: THREE.InstancedMesh;
  private readonly drops: THREE.InstancedMesh;
  private readonly routes: FinRoute[] = [];
  private readonly jumps: Jump[] = [];
  private readonly splashes: Splash[] = [];
  private readonly schools: School[] = [];
  private readonly swimmers: SurfaceFish[] = [];
  private readonly obstacles: number[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly local = new THREE.Matrix4();
  private readonly transform = new THREE.Object3D();
  private readonly rotation = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly size = new THREE.Vector3();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly materials: THREE.Material[] = [];
  private seed = 0x51f6a2;
  private initialized = false;
  private elapsed = 0;
  private nextJump = 2.8;
  private encounter = 0;
  private splashCursor = 0;
  private frame = 0;
  private jumpButton: HTMLButtonElement | null = null;
  private toggle: HTMLInputElement | null = null;
  enabled = true;

  constructor(ramps: { workerLayout?: readonly RampPlacement[] }) {
    this.group.name = "Surface wildlife";
    const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.18, side: THREE.DoubleSide });
    const foam = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide });
    const spray = new THREE.MeshBasicMaterial({ color: 0xcce6e7 });
    const ring = new THREE.MeshBasicMaterial({ color: 0xc8e4e4, transparent: true, opacity: 0.53, depthWrite: false, side: THREE.DoubleSide });
    this.materials.push(skin, foam, spray, ring);
    const make = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    };
    this.fins = make(sharkGeometry(), skin, 3);
    this.wakes = make(wakeGeometry(), foam, 3);
    this.wakes.renderOrder = 4;
    this.fish = make(fishGeometry(false), skin, 21);
    this.tails = make(fishGeometry(true), skin, 21);
    const ringGeometry = new THREE.RingGeometry(0.92, 1, 32);
    ringGeometry.rotateX(-Math.PI / 2);
    this.rings = make(ringGeometry, ring, 16);
    this.rings.renderOrder = 5;
    this.drops = make(new THREE.IcosahedronGeometry(1, 0), spray, 96);
    this.fins.name = "Shark fins"; this.wakes.name = "Shark wakes";
    this.fish.name = "Jumping fish"; this.tails.name = "Fish tails";
    this.rings.name = "Splash rings"; this.drops.name = "Splash droplets";
    for (let i = 0; i < 3; i++) {
      this.routes.push({ x: 0, z: 0, fx: 0, fz: -1, phase: 0, radius: 10, depth: 7, rate: 0.2,
        scale: 1, age: 1, sinking: 0, pitch: 0, roll: 0 });
      this.jumps.push({ x: 0, z: 0, vx: 0, vz: 0, age: 0, delay: 0, duration: 1.4, peak: 1.6, scale: 1, active: false, launched: false });
    }
    for (let i = 0; i < 8; i++) this.splashes.push({ x: 0, y: 0, z: 0, age: 2, seed: 0 });
    for (let i = 0; i < 2; i++) {
      this.schools.push({ x: 0, z: 0, fx: 0, fz: -1, phase: 0, age: 2, sinking: 0 });
    }
    for (let i = 0; i < 18; i++) {
      const angle = this.random() * Math.PI * 2, radius = Math.sqrt(this.random());
      this.swimmers.push({ side: Math.cos(angle) * radius * 2.2, forward: Math.sin(angle) * radius * 2.7,
        phase: this.random() * Math.PI * 2, scale: 0.8 + this.random() * 0.42,
        depth: 0.23 + this.random() * 0.36, surface: 0, target: 0 });
    }
    const rampRadius = Math.hypot(RAMP_LENGTH / 2, RAMP_WIDTH / 2) + 2;
    for (const r of ramps.workerLayout ?? []) this.obstacles.push(r.x, r.z, rampRadius);
    for (const r of RING_LAYOUT) this.obstacles.push(r.x, r.z, 7);
    for (const p of BOOST_PAD_LAYOUT) this.obstacles.push(p.x, p.z, 5);
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private clear(x: number, z: number, margin: number): boolean {
    for (let i = 0; i < this.obstacles.length; i += 3) {
      const dx = x - this.obstacles[i]!, dz = z - this.obstacles[i + 1]!, r = this.obstacles[i + 2]! + margin;
      if (dx * dx + dz * dz < r * r) return false;
    }
    return true;
  }

  private spawnFin(route: FinRoute, index: number, boat: BoatPosition, initial: boolean): void {
    const fx = -Math.sin(boat.heading), fz = -Math.cos(boat.heading), rx = -fz, rz = fx;
    route.fx = fx; route.fz = fz;
    route.radius = 9 + this.random() * 4; route.depth = 5 + this.random() * 3;
    route.rate = 0.19 + this.random() * 0.06; route.scale = 0.85 + this.random() * 0.28;
    route.phase = index % 2 ? Math.PI : 0;
    let found = false;
    for (let attempt = 0; attempt < 12 && !found; attempt++) {
      const ahead = 19 + index * 12 + attempt * 2;
      const side = (index % 2 ? 8 : -6) + (attempt ? (this.random() - 0.5) * 30 : 0);
      route.x = boat.position.x + fx * ahead + rx * side;
      route.z = boat.position.z + fz * ahead + rz * side;
      found = true;
      for (let j = 0; j < 12; j++) {
        const a = j * Math.PI * 2 / 12;
        const x = route.x + rx * route.radius * Math.sin(a) + fx * route.depth * Math.cos(a);
        const z = route.z + rz * route.radius * Math.sin(a) + fz * route.depth * Math.cos(a);
        if (!this.clear(x, z, 3)) { found = false; break; }
      }
    }
    route.age = initial ? 2 : 0;
    route.sinking = 0;
    route.pitch = route.roll = 0;
  }

  private splash(x: number, y: number, z: number): void {
    const s = this.splashes[this.splashCursor++ % this.splashes.length]!;
    s.x = x; s.y = y; s.z = z; s.age = 0; s.seed = this.random() * 1000;
  }

  private spawnSchool(school: School, index: number, boat: BoatPosition, initial: boolean): void {
    const fx = -Math.sin(boat.heading), fz = -Math.cos(boat.heading), rx = -fz, rz = fx;
    school.fx = fx; school.fz = fz;
    for (let attempt = 0; attempt < 8; attempt++) {
      const ahead = 16 + index * 11 + attempt * 2;
      const side = (index ? 8 : -6) + (attempt ? (this.random() - 0.5) * 12 : 0);
      school.x = boat.position.x + fx * ahead + rx * side;
      school.z = boat.position.z + fz * ahead + rz * side;
      if (this.clear(school.x, school.z, 9)) break;
    }
    school.phase = index ? Math.PI : 0;
    school.age = initial ? 2 : 0;
    school.sinking = 0;
  }

  private placeFish(index: number, x: number, y: number, z: number, pitch: number, yaw: number,
    roll: number, scale: number, flick: number): void {
    this.place(this.fish, index, x, y, z, pitch, yaw, roll, scale);
    this.fish.getMatrixAt(index, this.matrix);
    this.local.makeRotationY(flick);
    this.local.setPosition(0, 0, 0.35);
    this.tails.setMatrixAt(index, this.matrix.multiply(this.local));
  }

  requestJump(): boolean {
    if (!this.enabled) return false;
    this.nextJump = this.elapsed;
    return true;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.toggle) this.toggle.checked = enabled;
  }

  mountControls(panel: HTMLElement | null, includeToggle: boolean): void {
    if (!panel) return;
    if (includeToggle) {
      const row = document.createElement("label");
      row.className = "toggle-row";
      const label = document.createElement("span"), toggle = document.createElement("input");
      this.toggle = toggle;
      label.className = "label"; label.textContent = "Surface wildlife";
      toggle.type = "checkbox"; toggle.className = "toggle"; toggle.checked = this.enabled;
      toggle.addEventListener("change", () => { this.setEnabled(toggle.checked); });
      row.append(label, toggle); panel.appendChild(row);
    }
    this.jumpButton = document.createElement("button");
    this.jumpButton.type = "button";
    this.jumpButton.className = "wildlife-jump";
    this.jumpButton.textContent = "Make fish jump";
    this.jumpButton.addEventListener("click", () => { this.requestJump(); });
    panel.appendChild(this.jumpButton);
  }

  private startJumps(boat: BoatPosition): boolean {
    const fx = -Math.sin(boat.heading), fz = -Math.cos(boat.heading), rx = -fz, rz = fx;
    const side = this.encounter++ % 2 ? 1 : -1;
    let x = 0, z = 0, vx = 0, vz = 0, found = false;
    for (let attempt = 0; attempt < 8 && !found; attempt++) {
      const direction = attempt % 2 ? -side : side;
      const ahead = 19 + this.random() * 8 + Math.min(10, Math.abs(boat.speed ?? 0) * 0.35);
      const across = direction * (4 + this.random() * 8);
      x = boat.position.x + fx * ahead + rx * across;
      z = boat.position.z + fz * ahead + rz * across;
      vx = -direction * rx * 5.2 + fx * 1.1; vz = -direction * rz * 5.2 + fz * 1.1;
      found = true;
      for (let step = 0; step <= 4; step++) {
        if (!this.clear(x + vx * step * 0.45, z + vz * step * 0.45, 4)) { found = false; break; }
      }
    }
    if (!found) return false;
    for (const jump of this.jumps) jump.active = false;
    const count = 1 + Math.floor(this.random() * 3);
    for (let i = 0; i < count; i++) {
      const jump = this.jumps[i]!;
      jump.x = x + rx * side * i * 1.5; jump.z = z + rz * side * i * 1.5;
      jump.vx = vx; jump.vz = vz; jump.age = -i * 0.28;
      jump.duration = 1.28 + this.random() * 0.22; jump.peak = 1.3 + this.random() * 0.8;
      jump.scale = 1.05 + this.random() * 0.55; jump.active = true; jump.launched = false;
    }
    return true;
  }

  private place(mesh: THREE.InstancedMesh, index: number, x: number, y: number, z: number,
    pitch: number, yaw: number, roll: number, scale: number): void {
    this.position.set(x, y, z);
    this.quaternion.setFromEuler(this.rotation.set(pitch, yaw, roll, "YXZ"));
    this.size.setScalar(scale);
    mesh.setMatrixAt(index, this.matrix.compose(this.position, this.quaternion, this.size));
  }

  update(dt: number, boat: BoatPosition, water: WaterHeight, tier: QualityTier): void {
    this.group.visible = this.enabled;
    if (this.jumpButton) this.jumpButton.disabled = !this.enabled;
    if (!this.enabled) return;
    dt = Math.max(0, Math.min(0.05, dt));
    this.elapsed += dt; this.frame++;
    if (!this.initialized) {
      for (let i = 0; i < this.routes.length; i++) this.spawnFin(this.routes[i]!, i, boat, true);
      for (let i = 0; i < this.schools.length; i++) this.spawnSchool(this.schools[i]!, i, boat, true);
      this.initialized = true;
    }
    const finCount = tier === "low" ? 2 : 3;
    let n = 0;
    for (let i = 0; i < finCount; i++) {
      const r = this.routes[i]!;
      const rx = -r.fz, rz = r.fx;
      r.phase += dt * r.rate; r.age += dt;
      const s = Math.sin(r.phase), c = Math.cos(r.phase);
      const x = r.x + rx * r.radius * s + r.fx * r.depth * c;
      const z = r.z + rz * r.radius * s + r.fz * r.depth * c;
      const vx = rx * r.radius * c - r.fx * r.depth * s;
      const vz = rz * r.radius * c - r.fz * r.depth * s;
      const dx = x - boat.position.x, dz = z - boat.position.z, dist = Math.hypot(dx, dz);
      const ahead = dx * -Math.sin(boat.heading) + dz * -Math.cos(boat.heading);
      if (dist < 8) { this.spawnFin(r, i, boat, false); continue; }
      if (!r.sinking && (dist < 14 || dist > 85 || ahead < -35)) r.sinking = 0.0001;
      if (r.sinking) {
        r.sinking += dt;
        if (r.sinking > 0.85) { this.spawnFin(r, i, boat, false); continue; }
      }
      const h = water.heightAt(x, z);
      const yaw = Math.atan2(-vx, -vz);
      if ((this.frame + i) % 6 === 0) {
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rightX = -fz, rightZ = fx;
        const pitch = Math.atan((water.heightAt(x + fx * 1.5, z + fz * 1.5) - h) / 1.5);
        const roll = Math.atan((water.heightAt(x + rightX * 1.2, z + rightZ * 1.2) - h) / 1.2);
        r.pitch += (THREE.MathUtils.clamp(pitch, -0.18, 0.18) - r.pitch) * 0.5;
        r.roll += (THREE.MathUtils.clamp(roll, -0.18, 0.18) - r.roll) * 0.5;
      }
      const rise = Math.max(0, 1 - r.age / 0.9) * 1.5;
      const sink = r.sinking ? Math.min(1, r.sinking / 0.85) * 1.5 : 0;
      this.place(this.fins, n, x, h - rise - sink, z, r.pitch, yaw, r.roll + Math.sin(this.elapsed * 2 + i) * 0.025, r.scale);
      this.place(this.wakes, n, x, h - rise - sink, z, r.pitch, yaw, r.roll, r.scale);
      n++;
    }
    this.fins.count = this.wakes.count = n;

    if (this.elapsed >= this.nextJump) {
      this.nextJump = this.elapsed + (this.startJumps(boat) ? 4.5 + this.random() * 4 : 0.8);
    }
    let airborne = 0;
    const swimmerCount = tier === "low" ? 8 : 18;
    for (let g = 0; g < this.schools.length; g++) {
      const school = this.schools[g]!, rx = -school.fz, rz = school.fx;
      school.phase += dt * (g ? 0.24 : 0.28);
      school.age += dt;
      const sn = Math.sin(school.phase), cs = Math.cos(school.phase);
      const x = school.x + rx * 4 * sn + school.fx * 3 * (cs - 1);
      const z = school.z + rz * 4 * sn + school.fz * 3 * (cs - 1);
      const dx = x - boat.position.x, dz = z - boat.position.z;
      const distance = Math.hypot(dx, dz), ahead = dx * -Math.sin(boat.heading) + dz * -Math.cos(boat.heading);
      if (!school.sinking && (distance < 11 || distance > 65 || ahead < -22)) school.sinking = 0.0001;
      if (school.sinking) {
        school.sinking += dt;
        if (school.sinking > 0.75 || distance < 7) { this.spawnSchool(school, g, boat, false); continue; }
      }
      const yaw = Math.atan2(-(rx * 4 * cs - school.fx * 3 * sn),
        -(rz * 4 * cs - school.fz * 3 * sn));
      const sideX = Math.cos(yaw), sideZ = -Math.sin(yaw), fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      const dive = Math.max(0, 1 - school.age / 0.75) + Math.min(1, school.sinking / 0.75);
      for (let i = g; i < swimmerCount; i += 2) {
        const fish = this.swimmers[i]!;
        const side = fish.side + Math.sin(this.elapsed * 1.8 + fish.phase) * 0.17;
        const px = x + sideX * side + fx * fish.forward, pz = z + sideZ * side + fz * fish.forward;
        if (Math.hypot(px - boat.position.x, pz - boat.position.z) < 6 || !this.clear(px, pz, 1)) continue;
        if ((this.frame + i) % 6 === 0 || this.frame === 1) fish.target = water.heightAt(px, pz);
        if (this.frame === 1) fish.surface = fish.target;
        fish.surface += (fish.target - fish.surface) * Math.min(1, dt * 8);
        this.placeFish(airborne++, px, fish.surface - fish.depth - dive * 1.5, pz,
          Math.sin(this.elapsed * 2 + fish.phase) * 0.05, yaw, Math.sin(this.elapsed * 4 + fish.phase) * 0.08,
          fish.scale, Math.sin(this.elapsed * 11 + fish.phase) * 0.45);
      }
    }
    for (const jump of this.jumps) {
      if (!jump.active) continue;
      jump.age += dt;
      if (jump.age < 0) continue;
      const t = Math.min(1, jump.age / jump.duration);
      const x = jump.x + jump.vx * jump.age, z = jump.z + jump.vz * jump.age;
      if (Math.hypot(x - boat.position.x, z - boat.position.z) < 7) { jump.active = false; continue; }
      const h = water.heightAt(x, z);
      if (!jump.launched) { this.splash(jump.x, h, jump.z); jump.launched = true; }
      if (t >= 1) { this.splash(x, h, z); jump.active = false; continue; }
      const height = 4 * jump.peak * t * (1 - t);
      const vy = 4 * jump.peak * (1 - 2 * t) / jump.duration;
      const pitch = Math.atan2(vy, Math.hypot(jump.vx, jump.vz)), yaw = Math.atan2(-jump.vx, -jump.vz);
      this.placeFish(airborne, x, h + height - 0.08, z, pitch, yaw, Math.sin(t * 12) * 0.12,
        jump.scale, Math.sin(this.elapsed * 23 + jump.x) * 0.38);
      airborne++;
    }
    this.fish.count = this.tails.count = airborne;
    let rings = 0, drops = 0;
    for (const s of this.splashes) {
      s.age += dt;
      if (s.age >= 1.3) continue;
      for (let j = 0; j < 2; j++) {
        const age = s.age - j * 0.18;
        if (age < 0 || age >= 1.05) continue;
        const t = age / 1.05, radius = (0.15 + t * (1.5 + j * 0.5)) * Math.max(0.001, Math.sin(Math.PI * t));
        this.place(this.rings, rings++, s.x, s.y + 0.055, s.z, 0, 0, 0, radius);
      }
      if (s.age < 0.75) for (let j = 0; j < 12; j++) {
        const angle = j * 2.39996 + s.seed, v = 0.6 + (j % 4) * 0.27;
        const y = s.y + 0.07 + (1.7 + (j % 3) * 0.38) * s.age - 4.9 * s.age * s.age;
        if (y < s.y) continue;
        const radius = (0.024 + (j % 3) * 0.009) * (1 - s.age / 0.75);
        this.place(this.drops, drops++, s.x + Math.cos(angle) * v * s.age, y,
          s.z + Math.sin(angle) * v * s.age, 0, 0, 0, radius);
      }
    }
    this.rings.count = rings; this.drops.count = drops;
    this.fins.instanceMatrix.needsUpdate = this.wakes.instanceMatrix.needsUpdate = true;
    this.fish.instanceMatrix.needsUpdate = this.tails.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = this.drops.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of [this.fins, this.wakes, this.fish, this.tails, this.rings, this.drops]) {
      mesh.geometry.dispose(); mesh.dispose();
    }
    for (const material of this.materials) material.dispose();
  }
}
