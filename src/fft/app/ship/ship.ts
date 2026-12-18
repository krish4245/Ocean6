/**
 * The boat-mode ship: a `HullPhysics` rigid body driving a `ShipModel`, with
 * the "Buoyancy Probes" overlay alongside. The group's transform mirrors the
 * body every frame; `position` is the body's centre of mass, which sits on
 * the still waterline (`__app.hull()` reports it).
 */
import * as THREE from "three";
import type { RampSampler } from "../ramps";
import type { HeightSampler, HullSample } from "./hullPhysics";
import type { HullDimensions } from "./hullPhysics";
import { HullPhysics } from "./hullPhysics";
import { ProbesOverlay } from "./probesOverlay";
import { buildPredatorBoat } from "../assets/predatorBoat";
import { BOAT_CONFIG } from "./config";
import { PhysicsBridge } from "./physicsBridge";
import type { PredatorRig } from "../assets/predatorBoat";

export type ShipModelKind = "gltf" | "procedural";

export class Ship extends THREE.Group {
  /** Top speed, m/s. */
  static readonly CRUISE = HullPhysics.CRUISE;
  physics = new HullPhysics(BOAT_CONFIG);
  private readonly physicsBridge = new PhysicsBridge(this.physics);
  /** The center-console visual, or an optional glTF replacement. */
  model: THREE.Object3D;
  modelKind: ShipModelKind = "procedural";
  private disposeModel: () => void;
  private rigControls: PredatorRig | null = null;
  private animationTime = 0;
  private readonly poseRotation = new THREE.Quaternion();
  /** World-space overlay; add it to the scene beside the ship. */
  readonly probes: ProbesOverlay;

  constructor() {
    super();
    this.name = "Ship";
    const procedural = buildPredatorBoat(this.physics.dims);
    this.model = procedural.model;
    this.rigControls = procedural.rig;
    this.disposeModel = procedural.dispose;
    this.model.position.z = -this.physics.originShiftZ;
    this.add(this.model);
    this.probes = new ProbesOverlay(this.physics);
    this.sync();
  }

  get length(): number {
    return this.physics.dims.length;
  }

  get beam(): number {
    return this.physics.dims.beam;
  }

  /** Radians, 0 = −z. */
  get heading(): number {
    return this.physics.heading;
  }

  /** Signed speed along the heading, m/s. */
  get speed(): number {
    return this.physics.speed;
  }

  get pitch(): number {
    return this.physics.pitch;
  }

  get roll(): number {
    return this.physics.roll;
  }

  get samples(): readonly HullSample[] {
    return this.physics.samples;
  }

  /**
   * Swap the visual for `model` (waterline at y = 0, bow toward −z, centred
   * on the hull) and rebuild the physics for its `dims` so the buoyancy
   * columns match; the pose carries over. The old model is disposed.
   */
  setModel(
    model: THREE.Object3D,
    dims: HullDimensions,
    kind: ShipModelKind,
    dispose: () => void = () => {},
    rig: PredatorRig | null = null,
  ): void {
    const prev = this.physics;
    const p = prev.body.position;
    this.remove(this.model);
    this.disposeModel();
    this.model = model;
    this.modelKind = kind;
    this.disposeModel = dispose;
    this.rigControls = rig;
    this.physics = new HullPhysics({ ...BOAT_CONFIG, ...dims });
    this.physics.reset(p.x, p.y, p.z, prev.heading);
    Object.assign(this.physics.body.velocity, prev.body.velocity);
    Object.assign(this.physics.body.angularVelocity, prev.body.angularVelocity);
    this.physicsBridge.reset(this.physics);
    this.probes.setHull(this.physics);
    this.model.position.z = -this.physics.originShiftZ;
    this.add(this.model);
    this.sync();
  }

  /** Rest at (x, y, z) facing `heading`. */
  reset(x: number, y: number, z: number, heading = 0): void {
    this.physics.reset(x, y, z, heading);
    this.physicsBridge.reset(this.physics);
    this.sync();
  }

  addVelocity(x: number, z: number): void {
    this.physicsBridge.impulse(x, z);
  }

  /** Used by explicit stepping, where the caller needs the completed pose. */
  async flushPhysics(): Promise<void> {
    await this.physicsBridge.flush();
    this.sync();
  }

  /** Step the physics with the given controls (−1..1) and mirror the body. */
  update(dt: number, throttle: number, rudder: number, water: HeightSampler, brake = 0, ramps?: RampSampler): void {
    this.physics.throttle = throttle;
    this.physics.rudder = rudder;
    this.physics.brake = brake;
    if (!this.physicsBridge.advance(dt, water, ramps)) this.physics.step(dt, water, ramps);
    this.sync();
    this.probes.update();
    if (this.rigControls) {
      this.animationTime += dt;
      const t = this.animationTime;
      const spin = (1.5 + Math.abs(this.speed) * 2.2 + Math.abs(throttle) * 14) * dt;
      for (const prop of this.rigControls.props) prop.rotation.z += spin;
      for (const ob of this.rigControls.outboards) {
        ob.rotation.y = -rudder * 0.24;
        ob.rotation.x = Math.sin(t * 37) * 0.008 * (0.3 + Math.abs(throttle));
      }
      this.rigControls.wheel.rotation.z = rudder * 0.9;
      this.rigControls.throttles.rotation.x = -throttle * 0.45;
      for (let i = 0; i < this.rigControls.flexible.length; i++) {
        this.rigControls.flexible[i]!.rotation.x = Math.sin(t * (3.4 + i * 0.2) + i) * (0.025 + Math.abs(this.speed) * 0.0015);
      }
      for (const crew of this.rigControls.crew) crew.rotation.z = this.roll * -0.25 + Math.sin(t * 2.1) * 0.012;
      for (const flame of this.rigControls.flames) {
        flame.visible = throttle > 1.1;
        flame.scale.y = 0.7 + Math.sin(t * 51) * 0.16;
      }
    }
  }

  private sync(): void {
    const b = this.physics.body;
    const p = this.physics.previousPosition;
    const q = this.physics.previousOrientation;
    const a = this.physics.interpolation;
    this.position.set(p.x + (b.position.x - p.x) * a, p.y + (b.position.y - p.y) * a, p.z + (b.position.z - p.z) * a);
    this.quaternion.set(q.x, q.y, q.z, q.w).slerp(this.poseRotation.set(b.orientation.x, b.orientation.y, b.orientation.z, b.orientation.w), a);
  }

  override dispose(): void {
    this.physicsBridge.disable();
    this.disposeModel();
    this.probes.dispose();
  }
}
