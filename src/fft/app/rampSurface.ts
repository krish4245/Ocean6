/** The shared, DOM-free surface used by the ramp mesh and hull simulation. */
export interface RampSurfaceSample {
  y: number;
  slope: number;
  fwdX: number;
  fwdZ: number;
  u: number;
  exitY: number;
}

export interface RampSampler {
  sampleAt(x: number, z: number, out: RampSurfaceSample): boolean;
  readonly workerLayout?: readonly RampPlacement[];
}

export interface RampPlacement {
  x: number;
  z: number;
  yaw: number;
  heightScale?: number;
}

export const RAMP_LENGTH = 19;
export const RAMP_WIDTH = 10;
export const BASE_ENTRY_Y = -0.68;
export const BASE_EXIT_Y = 4.05;
const RAMP_RADIUS_SQ = (Math.hypot(RAMP_LENGTH * 0.5, RAMP_WIDTH * 0.5) + 1) ** 2;

export const DEFAULT_RAMP_LAYOUT: readonly RampPlacement[] = [
  { x: 0, z: -92, yaw: 0, heightScale: 1.0 },
  { x: 0, z: -245, yaw: 0.04, heightScale: 1.18 },
  { x: 105, z: -345, yaw: -0.62, heightScale: 1.12 },
  { x: 235, z: -255, yaw: -2.18, heightScale: 1.0 },
  { x: 235, z: -85, yaw: 3.02, heightScale: 1.08 },
  { x: 135, z: 75, yaw: 2.38, heightScale: 1.0 },
  { x: -115, z: 85, yaw: -2.35, heightScale: 1.05 },
  { x: -195, z: -65, yaw: 0.35, heightScale: 1.0 },
  { x: -145, z: -225, yaw: -0.22, heightScale: 1.26 },
  { x: -175, z: -235, yaw: -0.22, heightScale: 0.95 },
];

export interface CompiledRamp extends RampPlacement {
  cos: number;
  sin: number;
  heightScale: number;
  entryY: number;
  exitY: number;
}

export function compileRamps(layout: readonly RampPlacement[]): CompiledRamp[] {
  return layout.map(r => {
    const s = r.heightScale ?? 1;
    return { ...r, cos: Math.cos(r.yaw), sin: Math.sin(r.yaw), heightScale: s,
      entryY: BASE_ENTRY_Y * s, exitY: BASE_EXIT_Y * s };
  });
}

export function rampCurveY(u: number, entryY: number, exitY: number): number {
  return entryY + (exitY - entryY) * Math.pow(Math.max(0, Math.min(1, u)), 1.35);
}

export function sampleRamps(ramps: readonly CompiledRamp[], x: number, z: number, out: RampSurfaceSample): boolean {
  for (const r of ramps) {
    const dx = x - r.x, dz = z - r.z;
    if (dx * dx + dz * dz > RAMP_RADIUS_SQ) continue;
    const lx = dx * r.cos - dz * r.sin, lz = dx * r.sin + dz * r.cos;
    if (Math.abs(lx) > RAMP_WIDTH * 0.5 || Math.abs(lz) > RAMP_LENGTH * 0.5) continue;
    const u = Math.max(0, Math.min(1, (RAMP_LENGTH * 0.5 - lz) / RAMP_LENGTH));
    const rise = r.exitY - r.entryY;
    out.y = rampCurveY(u, r.entryY, r.exitY);
    out.slope = (rise / RAMP_LENGTH) * 1.35 * Math.pow(Math.max(0.02, u), 0.35);
    out.fwdX = -r.sin; out.fwdZ = -r.cos; out.u = u; out.exitY = r.exitY;
    return true;
  }
  return false;
}
