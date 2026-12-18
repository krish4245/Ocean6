import type { HullDimensions } from "./hullPhysics";
import type { RampPlacement } from "../rampSurface";

export type PhysicsRequest =
  | { kind: "init"; epoch: number; dims: HullDimensions; state: Float64Array }
  | { kind: "step"; epoch: number; dt: number; throttle: number; rudder: number; brake: number;
      impulseX: number; impulseZ: number; heights: Float64Array; state: Float64Array;
      layout?: readonly RampPlacement[] | null };

export interface PhysicsReply {
  kind: "state";
  epoch: number;
  state: Float64Array;
  heights: Float64Array;
}
