import type { QualityTier } from "../fft/core/params";

export const FISH_CAPACITY = 1400;
export const FISH_EVENT_CAPACITY = 32;
export const FISH_DEPTH_LIMIT = 10;
export const FISH_BUDGETS: Record<QualityTier, { count: number; species: number; caustics: number }> = {
  low: { count: 40, species: 2, caustics: 0 },
  medium: { count: 250, species: 3, caustics: 1 },
  high: { count: 700, species: 5, caustics: 2 },
  ultra: { count: 1400, species: 6, caustics: 2 },
  max: { count: 1400, species: 6, caustics: 2 },
};

/** Opacity at a depth below the water surface. */
export function fishDepthFade(depth: number): number {
  const t = Math.max(0, Math.min(1, (depth - 2) / (FISH_DEPTH_LIMIT - 2)));
  return 1 - t * t * (3 - 2 * t);
}

/** A ballistic arc with its highest point at half the duration. */
export function fishJumpHeight(elapsed: number, duration: number, peak: number): number {
  const t = Math.max(0, Math.min(1, elapsed / duration));
  return 4 * peak * t * (1 - t);
}

export function fishJumpVelocity(elapsed: number, duration: number, peak: number): number {
  const t = Math.max(0, Math.min(1, elapsed / duration));
  return 4 * peak * (1 - 2 * t) / duration;
}

export interface FishHeightSampler {
  heightAt(x: number, z: number): number;
}

const TAU = Math.PI * 2;
const HASH_WIDTH = 64;
const CELL = 4;
const SCHOOL_COUNT = 6;
const LONER = 255;
const SAMPLE_STRIDE = 32;
const SCHOOL_AHEAD = [15, 23, 32, 19, 38, 45] as const;
const SCHOOL_SIDE = [-4, 5, -9, 9, -12, 13] as const;

/**
 * World-space fish state. Arrays remain allocated when quality changes.
 * Heading zero points along -Z. State 0 swims and state 1 jumps.
 * Obstacles are optional packed world-space x, z, radius triples.
 */
export class FishBehavior {
  readonly positions = new Float32Array(FISH_CAPACITY * 3);
  readonly heading = new Float32Array(FISH_CAPACITY);
  readonly pitch = new Float32Array(FISH_CAPACITY);
  readonly speed = new Float32Array(FISH_CAPACITY);
  readonly size = new Float32Array(FISH_CAPACITY);
  readonly phase = new Float32Array(FISH_CAPACITY);
  readonly tint = new Float32Array(FISH_CAPACITY);
  readonly depth = new Float32Array(FISH_CAPACITY);
  readonly species = new Uint8Array(FISH_CAPACITY);
  readonly state = new Uint8Array(FISH_CAPACITY);

  // A consumer reads events (serial - 1) % FISH_EVENT_CAPACITY after eventSerial advances.
  readonly eventX = new Float32Array(FISH_EVENT_CAPACITY);
  readonly eventY = new Float32Array(FISH_EVENT_CAPACITY);
  readonly eventZ = new Float32Array(FISH_EVENT_CAPACITY);
  readonly eventTime = new Float32Array(FISH_EVENT_CAPACITY);
  /** 1 is an exit splash, 2 is an entry splash. */
  readonly eventKind = new Uint8Array(FISH_EVENT_CAPACITY);
  eventSerial = 0;
  count = 0;
  speciesCount = 0;
  caustics = 0;

  private readonly vx = new Float32Array(FISH_CAPACITY);
  private readonly vz = new Float32Array(FISH_CAPACITY);
  private readonly steeringX = new Float32Array(FISH_CAPACITY);
  private readonly steeringZ = new Float32Array(FISH_CAPACITY);
  private readonly cruise = new Float32Array(FISH_CAPACITY);
  private readonly targetDepth = new Float32Array(FISH_CAPACITY);
  private readonly surface = new Float32Array(FISH_CAPACITY);
  private readonly surfaceTarget = new Float32Array(FISH_CAPACITY);
  private readonly school = new Uint8Array(FISH_CAPACITY);
  private readonly jumpElapsed = new Float32Array(FISH_CAPACITY);
  private readonly jumpDuration = new Float32Array(FISH_CAPACITY);
  private readonly jumpPeak = new Float32Array(FISH_CAPACITY);
  private readonly heads = new Int32Array(HASH_WIDTH * HASH_WIDTH);
  private readonly next = new Int32Array(FISH_CAPACITY);
  private readonly schoolX = new Float64Array(SCHOOL_COUNT);
  private readonly schoolZ = new Float64Array(SCHOOL_COUNT);
  private readonly schoolAngle = new Float64Array(SCHOOL_COUNT);
  private readonly schoolSurface = new Float32Array(SCHOOL_COUNT);
  private seed: number;
  private initialized = false;
  private frame = 0;
  private elapsed = 0;
  private nextJump = 18;

  constructor(seed = 0x4f19e3) {
    this.seed = seed >>> 0;
    this.setTier("high");
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  setTier(tier: QualityTier): void {
    const budget = FISH_BUDGETS[tier];
    if (this.count === budget.count && this.speciesCount === budget.species) return;
    this.count = budget.count;
    this.speciesCount = budget.species;
    this.caustics = budget.caustics;
    this.initialized = false;
    this.state.fill(0);
    this.nextJump = this.elapsed + 12 + this.random() * 16;
  }

  private event(kind: number, x: number, y: number, z: number, time: number): void {
    const i = this.eventSerial++ % FISH_EVENT_CAPACITY;
    this.eventKind[i] = kind;
    this.eventX[i] = x;
    this.eventY[i] = y;
    this.eventZ[i] = z;
    this.eventTime[i] = time;
  }

  private clearOfObstacles(x: number, z: number, radius: number, obstacles?: Float32Array): boolean {
    if (!obstacles) return true;
    for (let j = 0; j + 2 < obstacles.length; j += 3) {
      const dx = x - obstacles[j]!, dz = z - obstacles[j + 1]!;
      const r = radius + obstacles[j + 2]!;
      if (dx * dx + dz * dz < r * r) return false;
    }
    return true;
  }

  private placeSchool(g: number, bx: number, bz: number, water: FishHeightSampler, heading: number): void {
    const fx = -Math.sin(heading), fz = -Math.cos(heading), rx = -fz, rz = fx;
    const ahead = SCHOOL_AHEAD[g]! + this.random() * 3;
    const side = SCHOOL_SIDE[g]! + (this.random() - 0.5) * 3;
    this.schoolX[g] = bx + fx * ahead + rx * side;
    this.schoolZ[g] = bz + fz * ahead + rz * side;
    // Cross the view from side to side as the schools swim.
    this.schoolAngle[g] = Math.atan2(rx * (g % 2 ? -1 : 1) + fx * 0.3,
      rz * (g % 2 ? -1 : 1) + fz * 0.3);
    this.schoolSurface[g] = water.heightAt(this.schoolX[g]!, this.schoolZ[g]!);
  }

  private placeFish(i: number, bx: number, bz: number, obstacles?: Float32Array): void {
    const g = this.school[i]!;
    let x = bx, z = bz;
    for (let attempt = 0; attempt < 8; attempt++) {
      const angle = this.random() * TAU;
      const radius = g === LONER ? 18 + this.random() * 54 : Math.sqrt(this.random()) * (3 + g * 0.7);
      x = (g === LONER ? bx : this.schoolX[g]!) + Math.cos(angle) * radius;
      z = (g === LONER ? bz : this.schoolZ[g]!) + Math.sin(angle) * radius;
      const dx = x - bx, dz = z - bz;
      if (dx * dx + dz * dz > 25 && this.clearOfObstacles(x, z, 1, obstacles)) break;
    }
    const k = i * 3;
    this.positions[k] = x;
    this.positions[k + 2] = z;
    const angle = g === LONER ? this.random() * TAU : this.schoolAngle[g]! + (this.random() - 0.5) * 0.8;
    const v = this.cruise[i]!;
    this.vx[i] = Math.sin(angle) * v;
    this.vz[i] = Math.cos(angle) * v;
    this.steeringX[i] = this.steeringZ[i] = 0;
    this.heading[i] = Math.atan2(-this.vx[i]!, -this.vz[i]!);
    this.pitch[i] = 0;
    this.speed[i] = v;
    this.targetDepth[i] = g === 0 || g === 1 || g === 3
      ? 0.35 + this.random() * 1.25
      : 0.7 + this.random() * (g === LONER ? 3.8 : 3.5);
    const h = g === LONER ? this.schoolSurface[0]! : this.schoolSurface[g]!;
    this.surface[i] = this.surfaceTarget[i] = h;
    this.positions[k + 1] = h - this.targetDepth[i]!;
    this.depth[i] = this.targetDepth[i]!;
    this.state[i] = 0;
  }

  private initialize(bx: number, bz: number, heading: number, water: FishHeightSampler, obstacles?: Float32Array): void {
    for (let g = 0; g < SCHOOL_COUNT; g++) this.placeSchool(g, bx, bz, water, heading);
    for (let i = 0; i < this.count; i++) {
      const g = this.random() < 0.09 ? LONER : i % SCHOOL_COUNT;
      this.school[i] = g;
      this.species[i] = g === LONER ? Math.floor(this.random() * this.speciesCount) : g % this.speciesCount;
      this.phase[i] = this.random() * TAU;
      this.tint[i] = this.random();
      this.size[i] = 0.68 + this.random() * (0.62 + this.species[i]! * 0.035);
      this.cruise[i] = 0.65 + this.random() * 1.15;
      this.placeFish(i, bx, bz, obstacles);
    }
    this.initialized = true;
  }

  private startJump(time: number, bx: number, bz: number, water: FishHeightSampler, obstacles?: Float32Array): void {
    const i = Math.floor(this.random() * this.count);
    if (this.state[i] === 1) return;
    const angle = this.random() * TAU, distance = 20 + this.random() * 100;
    const x = bx + Math.sin(angle) * distance, z = bz + Math.cos(angle) * distance;
    const dir = this.random() * TAU, vx = Math.sin(dir) * 4.8, vz = Math.cos(dir) * 4.8;
    if (!this.clearOfObstacles(x, z, 3, obstacles) ||
        !this.clearOfObstacles(x + vx * 1.2, z + vz * 1.2, 3, obstacles)) return;
    this.beginJump(i, time, x, z, vx, vz, 0.95 + this.random() * 0.25, 1 + this.random() * 0.8, water);
  }

  private beginJump(i: number, time: number, x: number, z: number, vx: number, vz: number,
    duration: number, peak: number, water: FishHeightSampler): void {
    const k = i * 3, h = water.heightAt(x, z);
    this.positions[k] = x; this.positions[k + 1] = h; this.positions[k + 2] = z;
    this.vx[i] = vx; this.vz[i] = vz;
    this.speed[i] = Math.sqrt(vx * vx + vz * vz);
    this.heading[i] = Math.atan2(-vx, -vz);
    this.pitch[i] = 0;
    this.depth[i] = 0;
    this.state[i] = 1;
    this.jumpElapsed[i] = 0;
    this.jumpDuration[i] = duration;
    this.jumpPeak[i] = peak;
    this.event(1, x, h, z, time);
  }

  /** Trigger a repeatable jump ahead of the boat for capture and debugging. */
  triggerJumpNear(time: number, bx: number, bz: number, heading: number, water: FishHeightSampler,
    obstacles?: Float32Array): boolean {
    if (!this.count || !this.caustics) return false;
    if (!this.initialized) this.initialize(bx, bz, heading, water, obstacles);
    const fx = -Math.sin(heading), fz = -Math.cos(heading);
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    for (let candidate = 0; candidate < 5; candidate++) {
      const side = candidate === 0 ? 0 : (candidate % 2 ? 1 : -1) * Math.ceil(candidate / 2) * 3;
      const x = bx + fx * 27 + rx * side, z = bz + fz * 27 + rz * side;
      const vx = fx * 4.8, vz = fz * 4.8;
      let safe = true;
      for (let step = 0; step <= 4; step++) {
        if (!this.clearOfObstacles(x + vx * step * 0.3, z + vz * step * 0.3, 3, obstacles)) {
          safe = false; break;
        }
      }
      if (!safe) continue;
      let nearest = -1, best = Infinity;
      for (let i = 0; i < this.count; i++) {
        if (this.state[i] === 1) continue;
        const dx = this.positions[i * 3]! - x, dz = this.positions[i * 3 + 2]! - z;
        const distance = dx * dx + dz * dz;
        if (distance < best) { best = distance; nearest = i; }
      }
      if (nearest < 0) return false;
      this.beginJump(nearest, time, x, z, vx, vz, 1.1, 1.5, water);
      return true;
    }
    return false;
  }

  /** Find a shallow fish ahead of the boat for a capture camera. */
  focus(out: Float32Array, bx: number, bz: number, heading: number): boolean {
    if (!this.initialized || out.length < 3) return false;
    const fx = -Math.sin(heading), fz = -Math.cos(heading);
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    let best = -1, score = Infinity;
    for (let i = 0; i < this.count; i++) {
      if (this.state[i] !== 0 || this.depth[i]! > 8) continue;
      const k = i * 3, dx = this.positions[k]! - bx, dz = this.positions[k + 2]! - bz;
      const ahead = dx * fx + dz * fz, side = dx * rx + dz * rz;
      if (ahead < 8 || ahead > 55) continue;
      const rangePenalty = ahead < 12 ? (12 - ahead) * 8 : ahead > 35 ? (ahead - 35) * 8 : 0;
      const value = side * side + (ahead - 23) * (ahead - 23) * 0.15 + this.depth[i]! * 3 + rangePenalty;
      if (value < score) { score = value; best = i; }
    }
    if (best < 0) return false;
    out[0] = this.positions[best * 3]!;
    out[1] = this.positions[best * 3 + 1]!;
    out[2] = this.positions[best * 3 + 2]!;
    return true;
  }

  /** Advances the preallocated simulation. No arrays or objects are created here. */
  update(dt: number, time: number, bx: number, bz: number, boatHeading: number, boatSpeed: number,
    water: FishHeightSampler, obstacles?: Float32Array): void {
    if (!this.count) return;
    if (!this.initialized) this.initialize(bx, bz, boatHeading, water, obstacles);
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    this.elapsed += dt;
    this.frame++;

    // Move the school centres at a steady speed and recycle distant schools.
    for (let g = 0; g < SCHOOL_COUNT; g++) {
      let dx = this.schoolX[g]! - bx, dz = this.schoolZ[g]! - bz;
      const ahead = dx * -Math.sin(boatHeading) + dz * -Math.cos(boatHeading);
      if (dx * dx + dz * dz > 65 * 65 || ahead < -24) this.placeSchool(g, bx, bz, water, boatHeading);
      this.schoolAngle[g] += Math.sin(time * 0.18 + g * 2.1) * dt * 0.13;
      const angle = this.schoolAngle[g]!;
      this.schoolX[g] += Math.sin(angle) * dt * 1.1;
      this.schoolZ[g] += Math.cos(angle) * dt * 1.1;
      if (g === this.frame % SCHOOL_COUNT) {
        this.schoolSurface[g] = water.heightAt(this.schoolX[g]!, this.schoolZ[g]!);
      }
    }

    if (this.caustics > 0 && this.elapsed >= this.nextJump) {
      this.startJump(time, bx, bz, water, obstacles);
      this.nextJump = this.elapsed + 12 + this.random() * 16;
    }

    // A wrapped spatial hash. Distance checks reject cells from distant wraps.
    this.heads.fill(-1);
    for (let i = 0; i < this.count; i++) {
      if (this.state[i] === 1) continue;
      const k = i * 3, x = this.positions[k]!, z = this.positions[k + 2]!;
      const cell = (Math.floor(x / CELL) & 63) + ((Math.floor(z / CELL) & 63) << 6);
      this.next[i] = this.heads[cell]!;
      this.heads[cell] = i;
    }

    const boatForwardX = -Math.sin(boatHeading), boatForwardZ = -Math.cos(boatHeading);
    for (let i = 0; i < this.count; i++) {
      const k = i * 3;
      let x = this.positions[k]!, z = this.positions[k + 2]!;
      if (this.state[i] === 1) {
        const t = this.jumpElapsed[i]! + dt, duration = this.jumpDuration[i]!, peak = this.jumpPeak[i]!;
        this.jumpElapsed[i] = t;
        x += this.vx[i]! * dt; z += this.vz[i]! * dt;
        const h = water.heightAt(x, z);
        this.positions[k] = x; this.positions[k + 2] = z;
        if (t >= duration) {
          this.event(2, x, h, z, time);
          this.state[i] = 0;
          this.surface[i] = this.surfaceTarget[i] = h;
          this.positions[k + 1] = h;
          this.targetDepth[i] = 0.8 + this.random() * 2;
          this.depth[i] = 0;
          this.pitch[i] = 0;
        } else {
          this.positions[k + 1] = h + fishJumpHeight(t, duration, peak);
          this.pitch[i] = Math.atan2(fishJumpVelocity(t, duration, peak), this.speed[i]!);
        }
        continue;
      }

      let dxBoat = x - bx, dzBoat = z - bz;
      if (dxBoat * dxBoat + dzBoat * dzBoat > 88 * 88) {
        this.placeFish(i, bx, bz, obstacles);
        continue;
      }
      // Fish turn gradually. Stagger neighbor searches across three frames.
      // Boat and obstacle avoidance below still runs for every fish every frame.
      if ((i + this.frame) % 3 === 0) {
        const g = this.school[i]!;
        const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
        let sepX = 0, sepZ = 0, alignX = 0, alignZ = 0, cohX = 0, cohZ = 0, neighbors = 0, seen = 0;
        for (let oz = -1; oz <= 1 && seen < 12; oz++) {
          for (let ox = -1; ox <= 1 && seen < 12; ox++) {
            const cell = ((cx + ox) & 63) + (((cz + oz) & 63) << 6);
            for (let j = this.heads[cell]!; j >= 0 && seen < 12; j = this.next[j]!) {
              if (j === i) continue;
              const n = j * 3, dx = this.positions[n]! - x, dz = this.positions[n + 2]! - z;
              const d2 = dx * dx + dz * dz;
              if (d2 < 0.0001 || d2 > 25) continue;
              seen++;
              if (d2 < 1.2) {
                sepX -= dx / Math.max(d2, 0.04);
                sepZ -= dz / Math.max(d2, 0.04);
              }
              if (g !== LONER && this.school[j] === g) {
                alignX += this.vx[j]!; alignZ += this.vz[j]!;
                cohX += dx; cohZ += dz; neighbors++;
              }
            }
          }
        }
        let ax = sepX * 2.4, az = sepZ * 2.4;
        if (neighbors > 0) {
          ax += (alignX / neighbors - this.vx[i]!) * 0.65 + cohX / neighbors * 0.18;
          az += (alignZ / neighbors - this.vz[i]!) * 0.65 + cohZ / neighbors * 0.18;
        }
        if (g !== LONER) {
          ax += (this.schoolX[g]! - x) * 0.045;
          az += (this.schoolZ[g]! - z) * 0.045;
        }
        const wander = Math.sin(time * 0.8 + this.phase[i]!) * 0.42;
        this.steeringX[i] = ax - this.vz[i]! * wander;
        this.steeringZ[i] = az + this.vx[i]! * wander;
      }
      let ax = this.steeringX[i]!, az = this.steeringZ[i]!;

      const boatD2 = dxBoat * dxBoat + dzBoat * dzBoat;
      const ahead = dxBoat * boatForwardX + dzBoat * boatForwardZ;
      const wakeSide = Math.abs(dxBoat * boatForwardZ - dzBoat * boatForwardX);
      const scared = boatD2 < 144 || (Math.abs(boatSpeed) > 4 && ahead < 0 && ahead > -28 && wakeSide < 5);
      if (scared) {
        const inv = 1 / Math.max(0.2, Math.sqrt(boatD2));
        if (boatD2 < 0.04) { dxBoat = Math.cos(this.phase[i]!); dzBoat = Math.sin(this.phase[i]!); }
        ax += dxBoat * inv * (4 + Math.abs(boatSpeed) * 0.2);
        az += dzBoat * inv * (4 + Math.abs(boatSpeed) * 0.2);
      }
      if (obstacles) {
        for (let j = 0; j + 2 < obstacles.length; j += 3) {
          const dx = x - obstacles[j]!, dz = z - obstacles[j + 1]!, r = obstacles[j + 2]! + 2;
          const d2 = dx * dx + dz * dz;
          if (d2 < r * r && d2 > 0.0001) {
            const f = (r / Math.sqrt(d2) - 1) * 2;
            ax += dx * f; az += dz * f;
          }
        }
      }
      let vx = this.vx[i]! + ax * dt, vz = this.vz[i]! + az * dt;
      const mag = Math.sqrt(vx * vx + vz * vz) || 0.001;
      const targetSpeed = this.cruise[i]! * (scared ? 2.6 : 1);
      const speed = this.speed[i]! + (targetSpeed - this.speed[i]!) * Math.min(1, dt * 3);
      vx *= speed / mag; vz *= speed / mag;
      x += vx * dt; z += vz * dt;

      // Enforce an exclusion radius even if a fish starts inside an obstacle.
      const bxDelta = x - bx, bzDelta = z - bz, bDist = Math.sqrt(bxDelta * bxDelta + bzDelta * bzDelta);
      if (bDist < 3.5) {
        const inv = 3.5 / Math.max(0.001, bDist);
        if (bDist < 0.001) { x = bx + 3.5; z = bz; }
        else { x = bx + bxDelta * inv; z = bz + bzDelta * inv; }
      }
      if (obstacles) {
        for (let j = 0; j + 2 < obstacles.length; j += 3) {
          const dx = x - obstacles[j]!, dz = z - obstacles[j + 1]!, r = obstacles[j + 2]! + 0.6;
          const d2 = dx * dx + dz * dz;
          if (d2 < r * r) {
            if (d2 < 0.0001) { x = obstacles[j]! + r; z = obstacles[j + 1]!; }
            else { const f = r / Math.sqrt(d2); x = obstacles[j]! + dx * f; z = obstacles[j + 1]! + dz * f; }
          }
        }
      }
      this.vx[i] = vx; this.vz[i] = vz; this.speed[i] = speed;
      this.heading[i] = Math.atan2(-vx, -vz);
      this.pitch[i] = 0;
      this.positions[k] = x; this.positions[k + 2] = z;
      // Stagger expensive wave samples. Each fish interpolates toward its latest sample.
      if (((i + this.frame) & (SAMPLE_STRIDE - 1)) === 0) this.surfaceTarget[i] = water.heightAt(x, z);
      this.surface[i] += (this.surfaceTarget[i]! - this.surface[i]!) * Math.min(1, dt * 5);
      this.positions[k + 1] += (this.surface[i]! - this.targetDepth[i]! - this.positions[k + 1]!) * Math.min(1, dt * 4);
      this.depth[i] = Math.max(0, this.surface[i]! - this.positions[k + 1]!);
    }
  }
}
