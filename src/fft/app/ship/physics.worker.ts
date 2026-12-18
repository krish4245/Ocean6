import { HullPhysics } from "./hullPhysics";
import { BOAT_CONFIG } from "./config";
import { compileRamps, sampleRamps, type CompiledRamp, type RampSurfaceSample } from "../rampSurface";
import type { PhysicsRequest, PhysicsReply } from "./physicsProtocol";

// Keep the worker independent of the DOM and renderer.
const port = globalThis as unknown as {
  onmessage: (event: MessageEvent<PhysicsRequest>) => void;
  postMessage: (message: PhysicsReply, transfer: ArrayBuffer[]) => void;
};
let hull: HullPhysics | null = null;
let epoch = -1;
let ramps: CompiledRamp[] | null = null;
const rampPoint: RampSurfaceSample = { y: 0, slope: 0, fwdX: 0, fwdZ: -1, u: 0, exitY: 4 };
const rampSampler = { sampleAt: (x: number, z: number, out: RampSurfaceSample) =>
  ramps !== null && sampleRamps(ramps, x, z, out) };
let heights: Float64Array = new Float64Array(0);
let sampleIndex = 0;
const water = { heightAt: () => heights[sampleIndex++] ?? 0 };

port.onmessage = ({ data: m }) => {
  if (m.kind === "init") {
    epoch = m.epoch;
    hull = new HullPhysics({ ...BOAT_CONFIG, ...m.dims });
    hull.readState(m.state);
    ramps = null;
    return;
  }
  if (!hull || m.epoch !== epoch) return;
  if (m.layout !== undefined) ramps = m.layout === null ? null : compileRamps(m.layout);
  hull.throttle = m.throttle;
  hull.rudder = m.rudder;
  hull.brake = m.brake;
  hull.body.velocity.x += m.impulseX;
  hull.body.velocity.z += m.impulseZ;
  heights = m.heights;
  sampleIndex = 0;
  hull.step(m.dt, water, ramps ? rampSampler : undefined);
  hull.writeState(m.state);
  const reply: PhysicsReply = { kind: "state", epoch, state: m.state, heights: m.heights };
  port.postMessage(reply, [m.state.buffer as ArrayBuffer, m.heights.buffer as ArrayBuffer]);
};
