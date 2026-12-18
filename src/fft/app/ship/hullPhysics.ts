/**
 * Hull physics (spec §1.9): a `RigidBody` driven by a 3×5 grid of hull
 * sample points. Each point is a vertical column of water-plane area `A_i`
 * whose bottom sits `draft_i` below the waterline in body space. Per step the
 * water height at each point's world xz gives its submerged depth `s_i`, and
 * the point pushes up with ρ·g·A_i·s_i (applied at the point, so an uneven
 * sea rolls and pitches the hull) and resists its own vertical velocity with
 * c_i·v_y (wave damping). Mass is chosen so the rest draft is exactly the
 * design draft: m = ρ Σ A_i draft_i, which puts the body origin (the
 * centre of mass) on the still waterline.
 *
 * Stability: with forces applied at depth d below the centre of mass the
 * roll torque is ρ g sinθ (m d / ρ − I_wp cosθ), so the hull rights itself
 * as long as the waterplane inertia I_wp = Σ A_i x_i² exceeds m d / ρ —
 * here BM ≈ 5 m against d ≈ 2 m.
 *
 * Throttle is a thrust along the heading against quadratic body-space drag
 * tuned so full throttle settles at `CRUISE`; rudder is a yaw torque scaled
 * by forward speed against linear yaw damping. Pure TypeScript (no three):
 * the overlay lives in `probesOverlay.ts`.
 */
import { boxInertia, eulerFromQuat, RigidBody, vec3, type Vec3 } from "../../core/rigidbody";
import type { RampSampler, RampSurfaceSample } from "../ramps";
import { halfBeamFraction, keelDepthFraction } from "./hullShape";
import { BOAT_CONFIG } from "./config";

export interface HeightSampler {
  heightAt(x: number, z: number): number;
}

export interface HullSample {
  /** Body-space position (x starboard, y up, z aft). */
  readonly local: Vec3;
  /** Water-plane area of the column, m². */
  readonly area: number;
  /** Depth of the column bottom below the waterline at rest, m. */
  readonly draft: number;
  /** Column height (submersion saturates here), m. */
  readonly height: number;
  /** World position this step. */
  readonly world: Vec3;
  /** Water height at the point this step. */
  waterY: number;
  /** Submerged depth this step, m (0 when clear of the water). */
  depth: number;
  /** Net vertical force applied at the point this step, N (buoyancy + damping). */
  force: number;
}

export interface HullDimensions {
  length: number;
  beam: number;
  draft: number;
}

export interface HullPhysicsOptions extends Partial<HullDimensions> {
  /** Water density, kg/m³. */
  rho?: number;
  /** Heave damping ratio. */
  damping?: number;
  /** Cruise speed at full throttle, m/s. */
  cruise?: number;
  /** Full-throttle acceleration from rest, m/s². */
  acceleration?: number;
  /** Steady yaw rate at full rudder and cruise, rad/s. */
  yawRate?: number;
}

const G = 9.81;
const FIXED_STEP = 1 / BOAT_CONFIG.physicsHz;

/** Body z of each station as a fraction of the hull length (aft positive). */
const STATION_Z = [0.4, 0.2, 0, -0.2, -0.4];
/** Side columns sit at this fraction of the local half-beam, with this draft fraction. */
const SIDE_X = 0.8;
const SIDE_DRAFT = 0.55;

export class HullPhysics {
  static readonly LENGTH = 40;
  static readonly BEAM = 10;
  static readonly DRAFT = 3;
  /** Top speed, m/s (~43 kn speedboat cruise). */
  static readonly CRUISE = 22;

  readonly body: RigidBody;
  readonly samples: readonly HullSample[];
  readonly dims: HullDimensions;
  /** Radius (m) of the sample footprint around the body position. */
  readonly footprintRadius: number;
  /**
   * Body z of the geometric hull centre (the loft's midpoint): the origin
   * sits at the rest centre of buoyancy, a little aft of it. The model is
   * translated by −originShiftZ to line up.
   */
  readonly originShiftZ: number;
  /** −1..1.25 (values > 1 represent boost) */
  throttle = 0;
  /** −1..1, positive turns to port (heading increases). */
  rudder = 0;
  /** Hydrodynamic brake 0..1 */
  brake = 0;
  /** Live telemetry updated every physics step for stunts & audio. */
  onRamp = false;
  airborne = false;
  inWaterCount = 0;
  onRampCount = 0;
  /** Interpolation fraction and the most recent water landing, in m/s. */
  interpolation = 0;
  landingSequence = 0;
  lastLandingImpact = 0;
  readonly previousPosition = vec3();
  readonly previousOrientation = { x: 0, y: 0, z: 0, w: 1 };
  private accumulator = 0;
  private readonly tmpRamp: RampSurfaceSample = { y: 0, slope: 0, fwdX: 0, fwdZ: -1, u: 0, exitY: 4 };
  private readonly rho: number;
  private readonly heaveDamping: number;
  private readonly thrust: number;
  private readonly dragForward: number;
  private readonly dragLateral: number;
  private readonly yawTorque: number;
  private readonly yawDamping: number;
  private readonly rollPitchDamping: number;
  private readonly cruise: number;

  constructor(opts: HullPhysicsOptions = {}) {
    const length = opts.length ?? HullPhysics.LENGTH;
    const beam = opts.beam ?? HullPhysics.BEAM;
    const draft = opts.draft ?? HullPhysics.DRAFT;
    this.dims = { length, beam, draft };
    this.rho = opts.rho ?? 1000;
    this.cruise = opts.cruise ?? HullPhysics.CRUISE;

    // Waterplane ≈ 0.7·L·B shared over the columns in proportion to the local beam.
    const waterplane = 0.7 * length * beam;
    const raw: { local: Vec3; weight: number; draft: number }[] = [];
    for (let s = 0; s < 5; s++) {
      const z = STATION_Z[s]! * length;
      const t = 0.5 - STATION_Z[s]!;
      const bf = halfBeamFraction(t);
      const keelDraft = draft * keelDepthFraction(t);
      raw.push({ local: vec3(0, -keelDraft, z), weight: bf, draft: keelDraft });
      for (const side of [-1, 1]) {
        raw.push({
          local: vec3(side * SIDE_X * bf * (beam / 2), -keelDraft * SIDE_DRAFT, z),
          weight: bf * 0.85,
          draft: keelDraft * SIDE_DRAFT,
        });
      }
    }
    const wsum = raw.reduce((a, r) => a + r.weight, 0);
    // Put the origin (centre of mass) at the rest centre of buoyancy so the
    // hull floats level: the bow's narrower stations carry less volume.
    const volume = raw.reduce((a, r) => a + r.weight * r.draft, 0);
    this.originShiftZ = raw.reduce((a, r) => a + r.weight * r.draft * r.local.z, 0) / volume;
    for (const r of raw) r.local.z -= this.originShiftZ;
    this.samples = raw.map((r) => ({
      local: r.local,
      area: (waterplane * r.weight) / wsum,
      draft: r.draft,
      height: draft * 2.5,
      world: vec3(),
      waterY: 0,
      depth: 0,
      force: 0,
    }));
    this.footprintRadius = Math.hypot(0.4 * length, beam / 2) + 1;

    const mass = this.rho * this.samples.reduce((a, s) => a + s.area * s.draft, 0);
    // Box inertia over the hull envelope; a little extra depth for the masts.
    const inertia = boxInertia(mass, beam, draft * 2.5, length * 0.9);
    this.body = new RigidBody({ mass, inertia, linearDrag: 0.02, angularDrag: 0 });

    const stiffness = this.rho * G * waterplane;
    const omegaHeave = Math.sqrt(stiffness / mass);
    this.heaveDamping = 2 * (opts.damping ?? 0.7) * mass * omegaHeave;

    const accel = opts.acceleration ?? 4.6;
    this.thrust = mass * accel;
    this.dragForward = this.thrust / (this.cruise * this.cruise);
    this.dragLateral = this.dragForward * 28;

    const yawRate = opts.yawRate ?? 0.72;
    this.yawDamping = inertia.y * 1.6;
    this.yawTorque = this.yawDamping * yawRate;
    this.rollPitchDamping = 0.45;
  }

  get mass(): number {
    return this.body.mass;
  }

  /** Heading in radians (0 = −z, increasing toward −x, i.e. to port). */
  get heading(): number {
    return eulerFromQuat(this.body.orientation).yaw;
  }

  /** Bow-up pitch, radians. */
  get pitch(): number {
    return eulerFromQuat(this.body.orientation).pitch;
  }

  /** Starboard-down roll, radians. */
  get roll(): number {
    return eulerFromQuat(this.body.orientation).roll;
  }

  /** Signed speed along the heading, m/s. */
  get speed(): number {
    const fwd = this.body.localToWorldDir(vec3(0, 0, -1));
    const v = this.body.velocity;
    return fwd.x * v.x + fwd.y * v.y + fwd.z * v.z;
  }

  /** Put the hull at rest at `(x, y, z)` facing `heading`. */
  reset(x: number, y: number, z: number, heading = 0): void {
    this.body.reset(vec3(x, y, z), heading);
    this.throttle = 0;
    this.rudder = 0;
    this.brake = 0;
    this.accumulator = this.interpolation = 0;
    this.airborne = this.onRamp = false;
    this.lastLandingImpact = 0;
    this.savePrevious();
    this.refreshSamples();
  }

  private savePrevious(): void {
    Object.assign(this.previousPosition, this.body.position);
    Object.assign(this.previousOrientation, this.body.orientation);
  }

  /** Compact state for transferring the solver between the worker and its render-side mirror. */
  get stateSize(): number { return 28 + this.samples.length * 3; }

  writeState(out: Float64Array): void {
    const b = this.body, p = b.position, q = b.orientation, v = b.velocity, w = b.angularVelocity;
    const a = this.previousPosition, r = this.previousOrientation;
    out[0]=p.x; out[1]=p.y; out[2]=p.z;
    out[3]=q.x; out[4]=q.y; out[5]=q.z; out[6]=q.w;
    out[7]=v.x; out[8]=v.y; out[9]=v.z;
    out[10]=w.x; out[11]=w.y; out[12]=w.z;
    out[13]=a.x; out[14]=a.y; out[15]=a.z;
    out[16]=r.x; out[17]=r.y; out[18]=r.z; out[19]=r.w;
    out[20]=this.accumulator; out[21]=this.interpolation;
    out[22]=Number(this.onRamp); out[23]=Number(this.airborne);
    out[24]=this.inWaterCount; out[25]=this.onRampCount;
    out[26]=this.lastLandingImpact; out[27]=this.landingSequence;
    for (let i=0, j=28; i<this.samples.length; i++, j+=3) {
      const s = this.samples[i]!;
      out[j]=s.depth; out[j+1]=s.waterY; out[j+2]=s.force;
    }
  }

  readState(src: Float64Array): void {
    const b = this.body, p = b.position, q = b.orientation, v = b.velocity, w = b.angularVelocity;
    const a = this.previousPosition, r = this.previousOrientation;
    p.x=src[0]!; p.y=src[1]!; p.z=src[2]!;
    q.x=src[3]!; q.y=src[4]!; q.z=src[5]!; q.w=src[6]!;
    v.x=src[7]!; v.y=src[8]!; v.z=src[9]!;
    w.x=src[10]!; w.y=src[11]!; w.z=src[12]!;
    a.x=src[13]!; a.y=src[14]!; a.z=src[15]!;
    r.x=src[16]!; r.y=src[17]!; r.z=src[18]!; r.w=src[19]!;
    this.accumulator=src[20]!; this.interpolation=src[21]!;
    this.onRamp=!!src[22]; this.airborne=!!src[23];
    this.inWaterCount=src[24]!; this.onRampCount=src[25]!;
    this.lastLandingImpact=src[26]!; this.landingSequence=src[27]!;
    for (let i=0, j=28; i<this.samples.length; i++, j+=3) {
      const s = this.samples[i]!;
      s.depth=src[j]!; s.waterY=src[j+1]!; s.force=src[j+2]!;
    }
    b.clear();
    this.refreshSamples();
  }

  /** Update the samples' world positions from the body pose. */
  refreshSamples(): void {
    for (const s of this.samples) {
      const w = this.body.localToWorld(s.local);
      s.world.x = w.x;
      s.world.y = w.y;
      s.world.z = w.z;
    }
  }

  /**
   * Advance on a fixed 120 Hz clock. The render pose interpolates between
   * adjacent steps. Water readback is sampled once per rendered frame.
   */
  step(dt: number, water: HeightSampler, ramps?: RampSampler): void {
    if (!(dt > 0)) return;
    this.refreshSamples();
    for (const s of this.samples) {
      s.waterY = water.heightAt(s.world.x, s.world.z);
    }
    this.accumulator += Math.min(dt, BOAT_CONFIG.maxFrameDelta);
    while (this.accumulator + 1e-9 >= FIXED_STEP) {
      this.savePrevious();
      this.substep(FIXED_STEP, ramps);
      this.accumulator = Math.max(0, this.accumulator - FIXED_STEP);
    }
    this.interpolation = this.accumulator / FIXED_STEP;
  }

  private substep(dt: number, ramps?: RampSampler): void {
    const body = this.body;
    const rho = this.rho;
    const wasAirborne = this.airborne;
    body.applyForce(vec3(0, -body.mass * G, 0));

    // Buoyancy + wave damping at each column, plus solid stunt-ramp deck support.
    const totalArea = this.samples.reduce((a, s) => a + s.area, 0);
    let waterCount = 0;
    let rampCount = 0;
    const sampleMass = body.mass / this.samples.length;
    for (const s of this.samples) {
      const w = body.localToWorld(s.local);
      s.world.x = w.x;
      s.world.y = w.y;
      s.world.z = w.z;
      const previousDepth = s.depth;
      const depth = Math.min(s.height, Math.max(0, s.waterY - w.y));
      s.depth = depth;
      let f = rho * G * s.area * depth;
      if (depth > 0) {
        waterCount++;
        const vy = body.velocityAt(w).y;
        const c = (this.heaveDamping * s.area) / totalArea;
        // Ease the damping in over the first half metre so a point touching
        // down does not kick.
        f -= c * vy * Math.min(1, depth / 0.5);
        // A short, capped impulse on newly wetted columns represents impact.
        if (previousDepth <= 0 && vy < -BOAT_CONFIG.slamThreshold) {
          f += Math.min(sampleMass * G * 12, rho * s.area * vy * vy * BOAT_CONFIG.slamStrength);
        }
      }

      if (ramps && ramps.sampleAt(w.x, w.z, this.tmpRamp)) {
        rampCount++;
        const pen = this.tmpRamp.y - w.y;
        if (this.tmpRamp.u > 0.72 && pen > 1.45) {
          // Deflect cleanly off the vertical exit back wall if hit backwards.
          body.applyForceAt(vec3(this.tmpRamp.fwdX * sampleMass * 45, 0, this.tmpRamp.fwdZ * sampleMass * 45), w);
        } else if (pen > 0) {
          const vPt = body.velocityAt(w);
          const fwdDot = vPt.x * this.tmpRamp.fwdX + vPt.z * this.tmpRamp.fwdZ;
          const vSurf = fwdDot * this.tmpRamp.slope;
          const relVy = vPt.y - vSurf;
          const clampPen = Math.min(1.6, pen);
          let rampUp = rho * G * s.area * clampPen * 7.2;
          if (relVy < 0) rampUp += -relVy * sampleMass * 18;
          f = Math.max(f, rampUp);
        }
      }

      s.force = f;
      if (f !== 0) body.applyForceAt(vec3(0, f, 0), w);
    }

    this.inWaterCount = waterCount;
    this.onRampCount = rampCount;
    this.onRamp = rampCount > 0;
    this.airborne = waterCount === 0 && rampCount === 0;
    if (wasAirborne && waterCount > 0) {
      this.lastLandingImpact = Math.max(0, -body.velocity.y);
      this.landingSequence++;
      const noseDown = Math.max(0, -this.pitch);
      const loss = Math.min(0.65, BOAT_CONFIG.landingPenalty * noseDown * Math.min(1, this.lastLandingImpact / 6));
      body.velocity.x *= 1 - loss;
      body.velocity.z *= 1 - loss;
    }

    // Hydrodynamic drag in body space (quadratic), thrust and rudder.
    const vb = body.worldToLocalDir(body.velocity);
    const fwdSpeed = -vb.z;
    const throttle = clamp(this.throttle, -1, 1.35);
    const hasPropDrive = waterCount > 0 || rampCount > 0;
    const thrust = hasPropDrive
      ? throttle >= 0
        ? throttle * this.thrust * (rampCount > 0 ? 1.18 : 1.0)
        : throttle * this.thrust * 0.45
      : 0;
    const dragScaleFwd = this.airborne ? 0.08 : 1.0;
    const dragScaleLat = this.airborne ? 0.12 : 1.0;
    const brakeDrag = !this.airborne && this.brake > 0 ? this.brake * this.thrust * 1.8 * Math.sign(fwdSpeed) : 0;
    const fz = this.dragForward * dragScaleFwd * fwdSpeed * Math.abs(fwdSpeed) + brakeDrag;
    const fx = -this.dragLateral * dragScaleLat * vb.x * Math.abs(vb.x);
    body.applyForce(body.localToWorldDir(vec3(fx, 0, fz)));
    // Outboard thrust acts below and aft of the centre of mass.
    if (thrust !== 0) {
      const steer = clamp(this.rudder, -1, 1) * 0.22;
      const force = body.localToWorldDir(vec3(thrust * Math.sin(steer), 0, -thrust * Math.cos(steer)));
      const mount = body.localToWorld(vec3(0, -this.dims.draft * 0.45, this.dims.length * 0.48));
      body.applyForceAt(force, mount);
    }

    const wb = body.worldToLocalDir(body.angularVelocity);
    const I = body.inertia;
    const rudder = clamp(this.rudder, -1, 1);
    const speedRatio = clamp(fwdSpeed / this.cruise, -1, 1);
    const turnAuthority = Math.abs(fwdSpeed) > 0.6 ? Math.sign(fwdSpeed) * Math.max(0.28, Math.abs(speedRatio)) : speedRatio;

    let ty: number;
    let tx: number;
    let tz: number;
    if (this.airborne) {
      // Mid-air GTA stunt responsiveness: W/S pitch flip, A/D fast 360° yaw spin + subtle roll.
      ty = rudder * this.yawTorque * 2.8 - I.y * 0.9 * wb.y;
      const flipInput = throttle < -0.1 ? -throttle * 3.8 : 0;
      tx = I.x * flipInput - I.x * 0.7 * wb.x;
      tz = I.z * 0.95 * rudder - I.z * 1.05 * wb.z;
    } else {
      ty = rudder * this.yawTorque * turnAuthority - this.yawDamping * wb.y;
      // Dynamic planing bow-up lift + inward turn banking like a sport speedboat.
      const planingRatio = clamp(fwdSpeed / this.cruise, 0, 1.25);
      const planingPitch = I.x * 0.42 * planingRatio * planingRatio;
      const bankRoll = I.z * 0.65 * rudder * planingRatio;
      // Self-righting assist after landing skewed from a mid-air flip/roll.
      const upWorld = body.localToWorldDir(vec3(0, 1, 0));
      const rightWorld = body.localToWorldDir(vec3(1, 0, 0));
      const righting = upWorld.y < 0.75 ? rightWorld.y * I.z * 4.5 : 0;
      tx = planingPitch - this.rollPitchDamping * I.x * wb.x;
      tz = bankRoll + righting - this.rollPitchDamping * I.z * wb.z;
    }
    body.applyTorque(body.localToWorldDir(vec3(tx, ty, tz)));

    body.integrate(dt);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
