/**
 * Open-ocean GTA-style interactive activities: glowing aerial & slalom rings,
 * floating neon Turbo Boost Pads, and a nearest-objective target vector for
 * the compass HUD. Uses `InstancedMesh` for just 2 total draw calls.
 */
import * as THREE from "three";

export interface RingDef {
  x: number;
  y: number;
  z: number;
  yaw: number;
  aerial: boolean;
}

export interface BoostPadDef {
  x: number;
  z: number;
  yaw: number;
}

export interface ActivityEvents {
  ringsHit: number;
  aerialRingsHit: number;
  padsHit: number;
  nearestDx: number;
  nearestDz: number;
  nearestDist: number;
  nearestLabel: string;
}

interface RingState extends RingDef {
  cooldown: number;
}

interface PadState extends BoostPadDef {
  cos: number;
  sin: number;
  cooldown: number;
}

const RING_RADIUS = 5.4;
const RING_HIT_DIST_SQ = 7.2 * 7.2;
const RING_HIT_HEIGHT = 5.6;
const RING_RESPAWN_SEC = 18;
const PAD_RESPAWN_SEC = 2.5;

export const RING_LAYOUT: readonly RingDef[] = [
  // Starter gate directly ahead -> leads onto Ramp #0 -> Aerial Ring #0!
  { x: 0, y: 2.5, z: -42, yaw: 0, aerial: false },
  { x: 0, y: 6.1, z: -122, yaw: 0, aerial: true },
  { x: -1.3, y: 6.9, z: -276, yaw: 0.04, aerial: true },
  { x: 52, y: 2.5, z: -312, yaw: -0.58, aerial: false },
  { x: 123, y: 6.5, z: -370, yaw: -0.62, aerial: true },
  { x: 186, y: 2.5, z: -312, yaw: -1.45, aerial: false },
  { x: 260, y: 6.2, z: -237, yaw: -2.18, aerial: true },
  { x: 242, y: 2.5, z: -158, yaw: 3.1, aerial: false },
  { x: 192, y: 2.5, z: 10, yaw: 2.48, aerial: false },
  { x: 8, y: 2.5, z: 106, yaw: 1.62, aerial: false },
  { x: -138, y: 7.3, z: -255, yaw: -0.22, aerial: true },
  { x: -74, y: 2.5, z: -148, yaw: -0.45, aerial: false },
];

export const BOOST_PAD_LAYOUT: readonly BoostPadDef[] = [
  { x: 0, z: -66, yaw: 0 },
  { x: -1, z: -214, yaw: 0.04 },
  { x: 86, z: -319, yaw: -0.62 },
  { x: 211, z: -273, yaw: -2.18 },
  { x: -138, z: -195, yaw: -0.22 },
  { x: -183, z: -36, yaw: 0.35 },
];

function makeBoostPadTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, size, size);
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, "rgba(0, 245, 255, 0.85)");
  grad.addColorStop(0.5, "rgba(255, 45, 195, 0.82)");
  grad.addColorStop(1, "rgba(0, 245, 255, 0.12)");
  ctx.fillStyle = grad;
  ctx.fillRect(16, 8, size - 32, size - 16);

  // Glowing speed chevrons pointing toward top (launch forward)
  ctx.lineWidth = 18;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#ffffff";
  for (const cy of [190, 128, 66]) {
    ctx.beginPath();
    ctx.moveTo(56, cy + 32);
    ctx.lineTo(128, cy);
    ctx.lineTo(200, cy + 32);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class OceanActivities extends THREE.Group {
  private readonly rings: RingState[];
  private readonly pads: PadState[];
  private readonly ringMesh: THREE.InstancedMesh;
  private readonly padMesh: THREE.InstancedMesh;
  private readonly padTex: THREE.CanvasTexture;
  private readonly dummy = new THREE.Object3D();
  private readonly colCyan = new THREE.Color(0x00f6ff);
  private readonly colGold = new THREE.Color(0xffca28);
  private readonly events: ActivityEvents = {
    ringsHit: 0,
    aerialRingsHit: 0,
    padsHit: 0,
    nearestDx: 0,
    nearestDz: -1,
    nearestDist: 0,
    nearestLabel: "RING",
  };

  constructor() {
    super();
    this.name = "OceanActivities";

    this.rings = RING_LAYOUT.map((r) => ({ ...r, cooldown: 0 }));
    this.pads = BOOST_PAD_LAYOUT.map((p) => ({
      ...p,
      cos: Math.cos(p.yaw),
      sin: Math.sin(p.yaw),
      cooldown: 0,
    }));

    const ringGeo = new THREE.TorusGeometry(RING_RADIUS, 0.42, 10, 28);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
    this.ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, this.rings.length);
    this.ringMesh.frustumCulled = false;

    for (let i = 0; i < this.rings.length; i++) {
      this.ringMesh.setColorAt(i, this.rings[i]!.aerial ? this.colGold : this.colCyan);
    }
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;

    this.padTex = makeBoostPadTexture();
    const padGeo = new THREE.PlaneGeometry(8.5, 9.5);
    padGeo.rotateX(-Math.PI * 0.5);
    const padMat = new THREE.MeshBasicMaterial({
      map: this.padTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.padMesh = new THREE.InstancedMesh(padGeo, padMat, this.pads.length);
    this.padMesh.frustumCulled = false;

    this.add(this.ringMesh, this.padMesh);
  }

  get ringCount(): number {
    return this.rings.length;
  }

  update(dt: number, simTime: number, hullX: number, hullY: number, hullZ: number): ActivityEvents {
    let ringsHit = 0;
    let aerialRingsHit = 0;
    let padsHit = 0;
    let bestDistSq = Infinity;
    let bestDx = 0;
    let bestDz = -1;
    let bestLabel = "RING";

    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i]!;
      if (r.cooldown > 0) {
        r.cooldown = Math.max(0, r.cooldown - dt);
        this.dummy.position.set(r.x, -500, r.z);
        this.dummy.scale.setScalar(0.01);
        this.dummy.updateMatrix();
        this.ringMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const dx = r.x - hullX;
      const dz = r.z - hullZ;
      const dSq = dx * dx + dz * dz;
      const dy = Math.abs(r.y - (hullY + 0.9));

      if (dSq < RING_HIT_DIST_SQ && dy < RING_HIT_HEIGHT) {
        r.cooldown = RING_RESPAWN_SEC;
        ringsHit++;
        if (r.aerial) aerialRingsHit++;
        this.dummy.position.set(r.x, -500, r.z);
        this.dummy.scale.setScalar(0.01);
        this.dummy.updateMatrix();
        this.ringMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestDx = dx;
        bestDz = dz;
        bestLabel = r.aerial ? "AERIAL RING" : "RING";
      }

      const bob = Math.sin(simTime * 2.4 + i * 0.9) * 0.35;
      const pulse = 1.0 + 0.04 * Math.sin(simTime * 4.0 + i);
      this.dummy.position.set(r.x, r.y + bob, r.z);
      this.dummy.rotation.set(0, r.yaw + Math.sin(simTime * 0.9 + i) * 0.14, simTime * 1.4 + i);
      this.dummy.scale.setScalar(pulse);
      this.dummy.updateMatrix();
      this.ringMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.ringMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.pads.length; i++) {
      const p = this.pads[i]!;
      if (p.cooldown > 0) p.cooldown = Math.max(0, p.cooldown - dt);

      const dx = hullX - p.x;
      const dz = hullZ - p.z;
      if (p.cooldown <= 0 && dx * dx + dz * dz < 64 && Math.abs(hullY) < 1.8) {
        const lx = dx * p.cos - dz * p.sin;
        const lz = dx * p.sin + dz * p.cos;
        if (Math.abs(lx) <= 4.3 && Math.abs(lz) <= 4.8) {
          p.cooldown = PAD_RESPAWN_SEC;
          padsHit++;
        }
      }

      const bob = Math.sin(simTime * 3.2 + i) * 0.06;
      const scale = p.cooldown > 0 ? 0.85 : 1.0 + 0.04 * Math.sin(simTime * 5 + i);
      this.dummy.position.set(p.x, 0.22 + bob, p.z);
      this.dummy.rotation.set(0, p.yaw, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.padMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.padMesh.instanceMatrix.needsUpdate = true;

    this.events.ringsHit = ringsHit;
    this.events.aerialRingsHit = aerialRingsHit;
    this.events.padsHit = padsHit;
    this.events.nearestDx = bestDx;
    this.events.nearestDz = bestDz;
    this.events.nearestDist = Math.sqrt(bestDistSq === Infinity ? 0 : bestDistSq);
    this.events.nearestLabel = bestLabel;
    return this.events;
  }

  dispose(): void {
    this.ringMesh.geometry.dispose();
    (this.ringMesh.material as THREE.Material).dispose();
    this.padMesh.geometry.dispose();
    (this.padMesh.material as THREE.Material).dispose();
    this.padTex.dispose();
  }
}
