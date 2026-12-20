/**
 * Camera modes: Orbit (1, three's OrbitControls), Fly (2, WASD/QE + mouse
 * drag look) and Boat (3, the rigid-body ship on the water with a chase
 * camera). One `CameraRig` owns the camera, the key state and the ship.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { RampSampler } from "./ramps";
import { Ship } from "./ship/ship";
import type { DrivingStyle } from './drivingStyle';

export type CameraMode = "orbit" | "fly" | "boat";
export const MODE_INDEX: Record<CameraMode, number> = { orbit: 1, fly: 2, boat: 3 };

export interface HeightSampler {
  heightAt(x: number, z: number): number;
}

export class Keys {
  private readonly down = new Set<string>();
  constructor(target: Window, signal?: AbortSignal) {
    target.addEventListener("keydown", (e) => {
      if (isTyping(e)) return;
      this.down.add(e.key.toLowerCase());
    }, { signal });
    target.addEventListener("keyup", (e) => this.down.delete(e.key.toLowerCase()), { signal });
    target.addEventListener("blur", () => this.clear(), { signal });
  }
  has(k: string): boolean {
    return this.down.has(k);
  }
  clear(): void {
    this.down.clear();
  }
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (t?.tagName === "INPUT") {
    const input = t as HTMLInputElement;
    if (["checkbox", "button", "range"].includes(input.type)) {
      return e.key === " " || (input.type === "range" && e.key.startsWith("Arrow"));
    }
  }
  return !!t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA");
}

export class CameraRig {
  private readonly listeners = new AbortController();
  readonly camera: THREE.PerspectiveCamera;
  /** The ship; `hull` is the historical name the app and tests use. */
  readonly hull = new Ship();
  /** Height above the water the ship starts from when boat mode initializes. */
  static readonly DROP_HEIGHT = 0.08;
  mode: CameraMode = "orbit";
  /** Rechargeable Nitro reserve (0..1) and active pad surge timer. */
  nitro = 1.0;
  photoMode = false;
  boosting = false;
  drivingStyle: DrivingStyle = 'cinematic';
  private turboTimer = 0;
  private readonly orbit: OrbitControls;
  private readonly keys: Keys;
  private yaw = 0;
  private pitch = 0;
  private boatOrbitYaw = 0.08;
  private boatOrbitPitch = 0.16;
  private boatChaseDist = 11.5;
  private boatCamView: 0 | 1 | 2 = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly modeListeners: ((m: CameraMode) => void)[] = [];
  lastWaterHeight = 0;
  private readonly lookTarget = new THREE.Vector3();
  // Per-frame temporaries (fly and boat mode); the update allocates nothing.
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly chasePosition = new THREE.Vector3();
  private readonly chaseVelocity = new THREE.Vector3();
  private shake = 0;
  private shakeTime = 0;
  private lastLanding = 0;

  constructor(
    private readonly dom: HTMLElement,
    aspect: number,
    private readonly water: HeightSampler,
    private readonly ramps?: RampSampler,
  ) {
    this.camera = new THREE.PerspectiveCamera(52, aspect, 0.5, 40000);
    this.camera.position.set(0, 14, 46);
    this.keys = new Keys(window, this.listeners.signal);
    this.orbit = new OrbitControls(this.camera, dom);
    this.orbit.target.set(0, 2, 0);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.minDistance = 4;
    this.orbit.maxDistance = 600;
    this.orbit.maxPolarAngle = Math.PI * 0.49;
    this.orbit.update();
    this.hull.visible = false;

    window.addEventListener("keydown", (e) => {
      if (isTyping(e)) return;
      if (e.key.toLowerCase() === "c" && this.mode === "boat" && !e.repeat) {
        this.boatCamView = ((this.boatCamView + 1) % 3) as 0 | 1 | 2;
      }
      if (e.key.toLowerCase() === "p" && this.mode === "boat" && !e.repeat) {
        this.photoMode = !this.photoMode;
        const dir = this.camera.getWorldDirection(this.tmpFwd);
        this.yaw = Math.atan2(-dir.x, -dir.z);
        this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
        this.keys.clear();
        this.dom.closest("#app")?.classList.toggle("photo-mode", this.photoMode);
        this.chasePosition.copy(this.camera.position);
        this.chaseVelocity.set(0, 0, 0);
      }
    }, { signal: this.listeners.signal });

    dom.addEventListener("pointerdown", (e) => {
      if (this.mode !== "fly" && this.mode !== "boat") return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      dom.setPointerCapture?.(e.pointerId);
    }, { signal: this.listeners.signal });
    dom.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      if (this.mode === "fly" || this.photoMode) {
        this.yaw -= dx * 0.003;
        this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.003, -1.4, 1.4);
      } else if (this.mode === "boat") {
        this.boatOrbitYaw -= dx * 0.004;
        this.boatOrbitPitch = THREE.MathUtils.clamp(this.boatOrbitPitch + dy * 0.003, -0.02, 0.65);
      }
    }, { signal: this.listeners.signal });
    dom.addEventListener(
      "wheel",
      (e) => {
        if (this.mode !== "boat") return;
        this.boatChaseDist = THREE.MathUtils.clamp(this.boatChaseDist + e.deltaY * 0.01, 7.0, 24.0);
      },
      { passive: true, signal: this.listeners.signal },
    );
    const stop = (): void => {
      this.dragging = false;
    };
    dom.addEventListener("pointerup", stop, { signal: this.listeners.signal });
    dom.addEventListener("pointercancel", stop, { signal: this.listeners.signal });
    dom.addEventListener("contextmenu", (e) => e.preventDefault(), { signal: this.listeners.signal });

  }

  onModeChange(cb: (m: CameraMode) => void): void {
    this.modeListeners.push(cb);
  }

  setDrivingStyle(style: DrivingStyle): void {
    this.drivingStyle = style;
    this.turboTimer = 0;
    this.boosting = false;
  }

  clearInput(): void {
    this.keys.clear();
    this.dragging = false;
  }

  dispose(): void {
    this.listeners.abort();
    this.orbit.dispose();
    this.hull.dispose();
  }

  setMode(m: CameraMode): void {
    if (m === this.mode) return;
    this.mode = m;
    if (this.photoMode) {
      this.photoMode = false;
      this.dom.closest("#app")?.classList.remove("photo-mode");
    }
    this.orbit.enabled = m === "orbit";
    this.hull.visible = m === "boat";
    if (m === "fly") {
      // Continue from the current view direction.
      const dir = this.camera.getWorldDirection(new THREE.Vector3());
      this.yaw = Math.atan2(-dir.x, -dir.z);
      this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    } else if (m === "boat") {
      // Place the boat gently at the waterline facing the distant island (-Z).
      this.hull.reset(0, this.water.heightAt(0, 0) + CameraRig.DROP_HEIGHT, 0, 0);
      this.boatOrbitYaw = 0.08;
      this.boatOrbitPitch = 0.16;
      this.camera.position.set(Math.sin(0.08) * 11.5, 3.6, Math.cos(0.08) * 11.5);
      this.chasePosition.copy(this.camera.position);
      this.chaseVelocity.set(0, 0, 0);
      this.lastLanding = this.hull.physics.landingSequence;
      this.lookTarget.set(0, 1.1, -3);
    } else {
      this.orbit.target.set(this.hull.position.x, 2, this.hull.position.z);
      const p = this.camera.position;
      if (p.y < 2) p.y = 2;
      this.orbit.update();
    }
    for (const l of this.modeListeners) l(m);
  }

  /** Point the fly camera along a world direction (yaw/pitch; roll stays 0). */
  setFlyDirection(dir: THREE.Vector3): void {
    const d = dir.clone().normalize();
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)), -1.4, 1.4);
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, "YXZ"));
  }

  /** Boost nitro fuel (0..1) and optionally trigger a brief forward turbo surge. */
  triggerBoost(nitroGain = 0.35, surgeSpeed = 7.5): void {
    if (this.drivingStyle === 'realistic') return;
    this.nitro = Math.min(1, this.nitro + nitroGain);
    this.turboTimer = 0.9;
    const h = this.hull;
    const fwdX = -Math.sin(h.heading);
    const fwdZ = -Math.cos(h.heading);
    h.addVelocity(fwdX * surgeSpeed, fwdZ * surgeSpeed);
  }

  update(dt: number): void {
    const k = this.keys;
    if (this.mode === "orbit") {
      this.orbit.update();
      return;
    }
    if (this.mode === "fly" || this.photoMode) {
      const speed = (k.has("shift") ? 60 : 20) * dt;
      const q = this.camera.quaternion.setFromEuler(this.tmpEuler.set(this.pitch, this.yaw, 0, "YXZ"));
      const fwd = this.tmpFwd.set(0, 0, -1).applyQuaternion(q);
      const right = this.tmpRight.set(1, 0, 0).applyQuaternion(q);
      const p = this.camera.position;
      if (k.has("w")) p.addScaledVector(fwd, speed);
      if (k.has("s")) p.addScaledVector(fwd, -speed);
      if (k.has("d")) p.addScaledVector(right, speed);
      if (k.has("a")) p.addScaledVector(right, -speed);
      if (k.has("e")) p.y += speed;
      if (k.has("q")) p.y -= speed;
      // Diving is allowed (underwater rendering); just don't fall forever.
      if (p.y < -60) p.y = -60;
      return;
    }
    // Boat.
    const h = this.hull;
    const rawThrottle = (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0);
    if (this.turboTimer > 0) this.turboTimer = Math.max(0, this.turboTimer - dt);
    const realistic = this.drivingStyle === 'realistic';
    const manualBoost = !realistic && k.has("shift") && rawThrottle > 0 && this.nitro > 0.02;
    this.boosting = this.turboTimer > 0 || manualBoost;
    if (manualBoost) {
      this.nitro = Math.max(0, this.nitro - dt * 0.22);
    } else {
      this.nitro = Math.min(1, this.nitro + dt * 0.16);
    }
    const boostMult = this.turboTimer > 0 ? 1.48 : manualBoost ? 1.38 : 1.0;
    const throttle = (this.turboTimer > 0 ? 1 : rawThrottle) * boostMult;
    const rudder = (k.has("a") || k.has("arrowleft") ? 1 : 0) - (k.has("d") || k.has("arrowright") ? 1 : 0);
    const brake = k.has(" ") ? 1 : 0;
    h.update(dt, throttle, rudder, this.water, brake, realistic ? undefined : this.ramps);
    this.lastWaterHeight = this.water.heightAt(h.position.x, h.position.z);
    const trackBaseY = h.physics.airborne || h.physics.onRamp ? Math.max(this.lastWaterHeight, h.position.y) : this.lastWaterHeight;

    // Speed-sensitive FOV for GTA-style cruise & nitro boost sensation.
    const speedRatio = THREE.MathUtils.clamp(Math.abs(h.speed) / 28, 0, 1.15);
    const boostFov = this.turboTimer > 0 || manualBoost ? 4.5 : 0;
    const targetFov = realistic ? (this.boatCamView === 2 ? 60 : 55)
      : this.boatCamView === 2 ? 60 + boostFov : 52 + speedRatio * 7.5 + boostFov;
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4));
      this.camera.updateProjectionMatrix();
    }

    if (this.boatCamView === 2) {
      // Bow / helm first-person view.
      const fwd = this.tmpFwd.set(-Math.sin(h.heading), 0, -Math.cos(h.heading));
      const ideal = this.tmpRight.copy(h.position).addScaledVector(fwd, realistic ? -1.16 : 1.6);
      if (realistic) {
        ideal.x += Math.cos(h.heading) * 0.48;
        ideal.z -= Math.sin(h.heading) * 0.48;
      }
      ideal.y = Math.max(h.position.y + 1.55, trackBaseY + 1.45);
      this.camera.position.lerp(ideal, Math.min(1, dt * 12));
      this.lookTarget.copy(h.position).addScaledVector(fwd, 28);
      this.lookTarget.y = trackBaseY + 1.3;
      this.camera.lookAt(this.lookTarget);
      if (realistic) this.camera.rotateZ(THREE.MathUtils.clamp(h.roll * 0.35, -0.12, 0.12));
      return;
    }

    // GTA 6 third-person chase camera: trails directly behind the stern and
    // gently re-centers when steering/throttling unless the user is dragging.
    if (!this.dragging && (rawThrottle !== 0 || rudder !== 0)) {
      this.boatOrbitYaw = THREE.MathUtils.lerp(this.boatOrbitYaw, rudder * -0.14, Math.min(1, dt * 2.2));
      this.boatOrbitPitch = THREE.MathUtils.lerp(this.boatOrbitPitch, 0.16, Math.min(1, dt * 2.0));
    }
    const baseDist = this.boatChaseDist;
    const dist = baseDist + speedRatio * 1.8;
    const angle = h.heading + this.boatOrbitYaw;
    const horiz = Math.cos(this.boatOrbitPitch) * dist;
    const vert = this.boatCamView === 1 ? 1.05 + dist * 0.035 : Math.sin(this.boatOrbitPitch) * dist + 1.5;
    const ideal = this.tmpFwd.set(Math.sin(angle) * horiz, vert, Math.cos(angle) * horiz).add(h.position);
    ideal.y = Math.max(ideal.y, this.lastWaterHeight + (this.boatCamView === 1 ? 0.9 : 2.2));
    // Feed forward the boat's motion, then critically damp the remaining error.
    ideal.x += h.physics.body.velocity.x * 0.16;
    ideal.z += h.physics.body.velocity.z * 0.16;
    const omega = 8, decay = Math.exp(-omega * dt);
    for (const axis of ["x", "y", "z"] as const) {
      const error = this.chasePosition[axis] - ideal[axis];
      const c = this.chaseVelocity[axis] + omega * error;
      this.chasePosition[axis] = ideal[axis] + (error + c * dt) * decay;
      this.chaseVelocity[axis] = (this.chaseVelocity[axis] - omega * c * dt) * decay;
    }
    if (this.lastLanding !== h.physics.landingSequence) {
      this.lastLanding = h.physics.landingSequence;
      this.shake = Math.min(0.22, h.physics.lastLandingImpact * 0.018);
    }
    this.shakeTime += dt;
    this.shake *= Math.exp(-dt * 5);
    this.camera.position.copy(this.chasePosition);
    const vibration = realistic ? speedRatio * 0.003 : speedRatio * 0.012 + this.shake;
    this.camera.position.x += Math.sin(this.shakeTime * 31) * vibration;
    this.camera.position.y += Math.sin(this.shakeTime * 43 + 0.7) * vibration;
    const lookAhead = realistic ? 6 : 3.5;
    const aheadX = h.position.x - Math.sin(h.heading) * lookAhead;
    const aheadZ = h.position.z - Math.cos(h.heading) * lookAhead;
    this.lookTarget.lerp(this.tmpRight.set(aheadX, trackBaseY + 1.15, aheadZ), Math.min(1, dt * 7.5));
    this.camera.lookAt(this.lookTarget);
    if (realistic) this.camera.rotateZ(THREE.MathUtils.clamp(h.roll * 0.12, -0.05, 0.05));
  }
}
