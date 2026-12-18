/**
 * Floating ocean stunt ramps: low-draw-call `InstancedMesh` ramps with
 * curved launch decks, bright GTA-style chevron markings, side rails,
 * and floating buoy beacons, plus an allocation-free surface sampler for
 * `HullPhysics`.
 */
import * as THREE from "three";
import {
  BASE_ENTRY_Y, BASE_EXIT_Y, RAMP_LENGTH, RAMP_WIDTH, DEFAULT_RAMP_LAYOUT,
  compileRamps, rampCurveY, sampleRamps,
  type CompiledRamp, type RampPlacement, type RampSampler, type RampSurfaceSample,
} from "./rampSurface";
export { DEFAULT_RAMP_LAYOUT } from "./rampSurface";
export type { RampPlacement, RampSampler, RampSurfaceSample } from "./rampSurface";

/** Crisp procedural painted deck texture with weathered planks + high-vis launch chevrons. */
function makeRampDeckTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  // Marine dark steel / weathered deck base
  ctx.fillStyle = "#222930";
  ctx.fillRect(0, 0, w, h);

  // Transverse grip planks
  for (let y = 0; y < h; y += 16) {
    ctx.fillStyle = y % 32 === 0 ? "#2a333c" : "#20272e";
    ctx.fillRect(0, y, w, 14);
    ctx.fillStyle = "#14181c";
    ctx.fillRect(0, y + 14, w, 2);
  }

  // Yellow/black GTA hazard side margins
  for (let y = 0; y < h; y += 24) {
    ctx.fillStyle = "#f7b500";
    ctx.fillRect(0, y, 16, 12);
    ctx.fillRect(w - 16, y, 16, 12);
    ctx.fillStyle = "#151515";
    ctx.fillRect(0, y + 12, 16, 12);
    ctx.fillRect(w - 16, y + 12, 16, 12);
  }

  // Bold launch chevrons pointing toward top (v=1 -> exit lip)
  ctx.lineWidth = 14;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const chevrons = [395, 295, 195, 95];
  for (let i = 0; i < chevrons.length; i++) {
    const cy = chevrons[i]!;
    ctx.strokeStyle = i === 3 ? "#ff5a1f" : "#ffb800";
    ctx.beginPath();
    ctx.moveTo(w * 0.25, cy + 36);
    ctx.lineTo(w * 0.5, cy);
    ctx.lineTo(w * 0.75, cy + 36);
    ctx.stroke();
  }

  // Tip caution stripe bar
  ctx.fillStyle = "#ff5a1f";
  ctx.fillRect(16, 0, w - 32, 18);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Build the curved wedge ramp geometry in local space (entry at +L/2, launch lip at -L/2). */
function buildRampDeckGeometry(): THREE.BufferGeometry {
  const segs = 12;
  const halfL = RAMP_LENGTH * 0.5;
  const halfW = RAMP_WIDTH * 0.5;
  const bottomY = -1.65;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushTri = (
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number,
  ): void => {
    const base = positions.length / 3;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uvs.push(au, av, bu, bv, cu, cv);
    indices.push(base, base + 1, base + 2);
  };

  for (let i = 0; i < segs; i++) {
    const u0 = i / segs;
    const u1 = (i + 1) / segs;
    const z0 = halfL - u0 * RAMP_LENGTH;
    const z1 = halfL - u1 * RAMP_LENGTH;
    const y0 = rampCurveY(u0, BASE_ENTRY_Y, BASE_EXIT_Y);
    const y1 = rampCurveY(u1, BASE_ENTRY_Y, BASE_EXIT_Y);

    // Top deck (CCW looking from +Y -> outward +Y normal)
    pushTri(-halfW, y0, z0, 0, u0, halfW, y0, z0, 1, u0, halfW, y1, z1, 1, u1);
    pushTri(-halfW, y0, z0, 0, u0, halfW, y1, z1, 1, u1, -halfW, y1, z1, 0, u1);

    // Left hull wall (-X)
    pushTri(-halfW, bottomY, z0, 0, 0, -halfW, y0, z0, 0, 0.2, -halfW, y1, z1, 0, 0.2);
    pushTri(-halfW, bottomY, z0, 0, 0, -halfW, y1, z1, 0, 0.2, -halfW, bottomY, z1, 0, 0);

    // Right hull wall (+X)
    pushTri(halfW, bottomY, z1, 0, 0, halfW, y1, z1, 0, 0.2, halfW, y0, z0, 0, 0.2);
    pushTri(halfW, bottomY, z1, 0, 0, halfW, y0, z0, 0, 0.2, halfW, bottomY, z0, 0, 0);
  }

  // Tall exit back wall (-Z face at launch lip)
  const exitZ = -halfL;
  const exitY = BASE_EXIT_Y;
  pushTri(-halfW, bottomY, exitZ, 0, 0, -halfW, exitY, exitZ, 0, 0.2, halfW, exitY, exitZ, 1, 0.2);
  pushTri(-halfW, bottomY, exitZ, 0, 0, halfW, exitY, exitZ, 1, 0.2, halfW, bottomY, exitZ, 1, 0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Merge two side rails + pontoon/beacon boxes into 2 simple accent geometries. */
function buildRailGeometry(): THREE.BufferGeometry {
  const halfL = RAMP_LENGTH * 0.5;
  const halfW = RAMP_WIDTH * 0.5;
  const railW = 0.28;
  const railH = 0.36;
  const segs = 12;

  const positions: number[] = [];
  const indices: number[] = [];

  const addBox = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, tiltX: number): void => {
    const b = new THREE.BoxGeometry(sx, sy, sz);
    b.rotateX(tiltX);
    b.translate(cx, cy, cz);
    const pos = b.attributes.position!;
    const idx = b.index!;
    const offset = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    for (let i = 0; i < idx.count; i++) {
      indices.push(offset + idx.getX(i));
    }
    b.dispose();
  };

  for (let i = 0; i < segs; i++) {
    const u0 = i / segs;
    const u1 = (i + 1) / segs;
    const z0 = halfL - u0 * RAMP_LENGTH;
    const z1 = halfL - u1 * RAMP_LENGTH;
    const y0 = rampCurveY(u0, BASE_ENTRY_Y, BASE_EXIT_Y);
    const y1 = rampCurveY(u1, BASE_ENTRY_Y, BASE_EXIT_Y);
    const segLen = Math.hypot(z0 - z1, y1 - y0) + 0.04;
    const tilt = Math.atan2(y1 - y0, z0 - z1);
    const midY = (y0 + y1) * 0.5 + railH * 0.45;
    const midZ = (z0 + z1) * 0.5;
    addBox(-halfW + railW * 0.5, midY, midZ, railW, railH, segLen, tilt);
    addBox(halfW - railW * 0.5, midY, midZ, railW, railH, segLen, tilt);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildBeaconGeometry(): THREE.BufferGeometry {
  const halfL = RAMP_LENGTH * 0.5;
  const halfW = RAMP_WIDTH * 0.5;
  const positions: number[] = [];
  const indices: number[] = [];

  const addMeshGeo = (g: THREE.BufferGeometry, x: number, y: number, z: number): void => {
    g.translate(x, y, z);
    const pos = g.attributes.position!;
    const idx = g.index!;
    const offset = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    for (let i = 0; i < idx.count; i++) {
      indices.push(offset + idx.getX(i));
    }
    g.dispose();
  };

  // Entry buoy markers + tall launch lip beacon flags for high visibility over waves
  for (const sx of [-1, 1]) {
    addMeshGeo(new THREE.CylinderGeometry(0.45, 0.45, 1.3, 8), sx * (halfW + 0.6), 0.15, halfL - 0.5);
    addMeshGeo(new THREE.CylinderGeometry(0.14, 0.14, 2.2, 6), sx * (halfW - 0.1), BASE_EXIT_Y + 1.0, -halfL + 0.3);
    addMeshGeo(new THREE.BoxGeometry(0.48, 0.48, 0.48), sx * (halfW - 0.1), BASE_EXIT_Y + 2.2, -halfL + 0.3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class WaterRamps extends THREE.Group implements RampSampler {
  private readonly ramps: CompiledRamp[];
  readonly workerLayout: readonly RampPlacement[];
  private readonly deckMesh: THREE.InstancedMesh;
  private readonly railMesh: THREE.InstancedMesh;
  private readonly beaconMesh: THREE.InstancedMesh;
  private readonly deckTex: THREE.CanvasTexture;

  constructor(layout: readonly RampPlacement[] = DEFAULT_RAMP_LAYOUT) {
    super();
    this.name = "WaterRamps";
    this.workerLayout = layout;
    this.ramps = compileRamps(layout);

    this.deckTex = makeRampDeckTexture();
    const deckGeo = buildRampDeckGeometry();
    const deckMat = new THREE.MeshStandardMaterial({
      map: this.deckTex,
      roughness: 0.65,
      metalness: 0.15,
    });

    const railGeo = buildRailGeometry();
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xffb800,
      roughness: 0.38,
      metalness: 0.45,
    });

    const beaconGeo = buildBeaconGeometry();
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xff4b1a,
      emissive: 0xff3b0a,
      emissiveIntensity: 0.55,
      roughness: 0.35,
      metalness: 0.2,
    });

    const count = this.ramps.length;
    this.deckMesh = new THREE.InstancedMesh(deckGeo, deckMat, count);
    this.railMesh = new THREE.InstancedMesh(railGeo, railMat, count);
    this.beaconMesh = new THREE.InstancedMesh(beaconGeo, beaconMat, count);
    // All 3 instanced meshes skip per-chunk culling bookkeeping cleanly across open ocean.
    this.deckMesh.frustumCulled = false;
    this.railMesh.frustumCulled = false;
    this.beaconMesh.frustumCulled = false;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const r = this.ramps[i]!;
      dummy.position.set(r.x, 0, r.z);
      dummy.rotation.set(0, r.yaw, 0);
      dummy.scale.set(1, r.heightScale, 1);
      dummy.updateMatrix();
      this.deckMesh.setMatrixAt(i, dummy.matrix);
      this.railMesh.setMatrixAt(i, dummy.matrix);
      this.beaconMesh.setMatrixAt(i, dummy.matrix);
    }
    this.deckMesh.instanceMatrix.needsUpdate = true;
    this.railMesh.instanceMatrix.needsUpdate = true;
    this.beaconMesh.instanceMatrix.needsUpdate = true;

    this.add(this.deckMesh, this.railMesh, this.beaconMesh);
  }

  get count(): number {
    return this.ramps.length;
  }

  sampleAt(x: number, z: number, out: RampSurfaceSample): boolean {
    return sampleRamps(this.ramps, x, z, out);
  }

  dispose(): void {
    this.deckMesh.geometry.dispose();
    (this.deckMesh.material as THREE.Material).dispose();
    this.railMesh.geometry.dispose();
    (this.railMesh.material as THREE.Material).dispose();
    this.beaconMesh.geometry.dispose();
    (this.beaconMesh.material as THREE.Material).dispose();
    this.deckTex.dispose();
  }
}
