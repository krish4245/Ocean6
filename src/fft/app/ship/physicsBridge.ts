import type { RampSampler } from "../rampSurface";
import { BOAT_CONFIG } from "./config";
import type { HeightSampler, HullPhysics } from "./hullPhysics";
import type { PhysicsReply, PhysicsRequest } from "./physicsProtocol";

/**
 * Keeps a render-side mirror of the authoritative worker solver. One packet
 * may be in flight at a time. Heights are sampled from the active water field
 * at the mirror's hull columns, matching HullPhysics.step's sample order.
 * Transferable arrays also work on hosts without cross-origin isolation.
 */
export class PhysicsBridge {
  private worker: Worker | null = null;
  private hull: HullPhysics;
  private epoch = 0;
  private inFlight = false;
  private elapsed = 0;
  private impulseX = 0;
  private impulseZ = 0;
  private state: Float64Array;
  private heights: Float64Array;
  private sentLayout: RampSampler["workerLayout"] | null | undefined;
  private water: HeightSampler | null = null;
  private ramps: RampSampler | undefined;
  private waiting: (() => void)[] = [];

  constructor(hull: HullPhysics) {
    this.hull = hull;
    this.state = new Float64Array(hull.stateSize);
    this.heights = new Float64Array(hull.samples.length);
    if (typeof Worker === "undefined") return;
    try {
      this.worker = new Worker(new URL("./physics.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = ({ data }: MessageEvent<PhysicsReply>) => this.receive(data);
      this.worker.onerror = (event) => { event.preventDefault(); this.disable(); };
      this.reset(hull);
    } catch {
      this.disable();
    }
  }

  reset(hull: HullPhysics): void {
    this.hull = hull;
    this.epoch++;
    this.inFlight = false;
    this.elapsed = this.impulseX = this.impulseZ = 0;
    this.sentLayout = undefined;
    this.water = null;
    this.ramps = undefined;
    this.state = new Float64Array(hull.stateSize);
    this.heights = new Float64Array(hull.samples.length);
    hull.writeState(this.state);
    if (this.worker) {
      const message: PhysicsRequest = { kind: "init", epoch: this.epoch, dims: hull.dims, state: this.state };
      this.worker.postMessage(message);
    }
    this.wake();
  }

  /** Apply boost immediately to the mirror and once to the worker. */
  impulse(x: number, z: number): void {
    this.hull.body.velocity.x += x;
    this.hull.body.velocity.z += z;
    if (this.worker) { this.impulseX += x; this.impulseZ += z; }
  }

  /** Returns false if the caller should run the synchronous solver. */
  advance(dt: number, water: HeightSampler, ramps?: RampSampler): boolean {
    if (!this.worker) return false;
    if (ramps && !ramps.workerLayout) { this.disable(); return false; }
    if (!(dt > 0)) return true;
    this.water = water;
    this.ramps = ramps;
    this.elapsed = Math.min(BOAT_CONFIG.maxFrameDelta, this.elapsed + dt);
    if (!this.inFlight) this.dispatch();
    return true;
  }

  private dispatch(): void {
    if (!this.worker || this.inFlight || !this.water || this.elapsed <= 0) return;
    const hull = this.hull;
    hull.refreshSamples();
    for (let i = 0; i < hull.samples.length; i++) {
      const p = hull.samples[i]!.world;
      this.heights[i] = this.water.heightAt(p.x, p.z);
    }
    const layout = this.ramps?.workerLayout ?? null;
    const message: PhysicsRequest = {
      kind: "step", epoch: this.epoch, dt: this.elapsed,
      throttle: hull.throttle, rudder: hull.rudder, brake: hull.brake,
      impulseX: this.impulseX, impulseZ: this.impulseZ,
      heights: this.heights, state: this.state,
      ...(layout !== this.sentLayout ? { layout } : {}),
    };
    this.sentLayout = layout;
    this.elapsed = this.impulseX = this.impulseZ = 0;
    this.inFlight = true;
    try {
      this.worker.postMessage(message, [this.state.buffer as ArrayBuffer, this.heights.buffer as ArrayBuffer]);
    } catch {
      this.disable();
    }
  }

  private receive(reply: PhysicsReply): void {
    if (reply.epoch !== this.epoch || reply.kind !== "state") return;
    this.state = reply.state;
    this.heights = reply.heights;
    this.hull.readState(this.state);
    // Boosts requested while the previous packet was in flight remain visible.
    this.hull.body.velocity.x += this.impulseX;
    this.hull.body.velocity.z += this.impulseZ;
    this.inFlight = false;
    this.wake();
  }

  private wake(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const resolve of waiting) resolve();
  }

  /** Drain outstanding work for deterministic, explicitly stepped sessions. */
  async flush(): Promise<void> {
    while (this.worker && (this.inFlight || this.elapsed > 0)) {
      if (!this.inFlight) this.dispatch();
      if (this.inFlight) await new Promise<void>(resolve => this.waiting.push(resolve));
    }
  }

  disable(): void {
    this.worker?.terminate();
    this.worker = null;
    this.inFlight = false;
    this.elapsed = this.impulseX = this.impulseZ = 0;
    this.wake();
  }
}
