/**
 * Endless 3D coral reef, stones, and caustics seafloor (`ReefSeafloor`).
 *
 * Tagged `userData.castsWaterDepth = true` so `ScenePass` renders the bed,
 * limestone reef boulders, brain/staghorn corals, and swaying sea fans into
 * `uSceneColor` + `uSceneDepth`. The water shader refracts them through the
 * waves so shallow reefs, stones, and corals are clearly visible from above.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { OceanParams } from "../core/params";
import { fbm } from "../core/terrain";
import { snapCamera } from "./clipmap";
import type { Sky } from "./sky";
import { withCommon } from "./shaders/include";
import reefVert from "./shaders/reef.vert.glsl?raw";
import reefFrag from "./shaders/reef.frag.glsl?raw";

const BED_SIZE = 240;
const BED_SEGS = 24;
const BED_CELL = BED_SIZE / BED_SEGS;

const GRID_CELL = 22;
const GRID_HALF = 2; // 5×5 cells = 110×110 m focused ahead of the boat

const STONES_PER_CELL = 2;
const MOUNDS_PER_CELL = 2;
const BRANCHES_PER_CELL = 1;
const FANS_PER_CELL = 1;

const TOTAL_CELLS = (GRID_HALF * 2 + 1) ** 2; // 25

/** Exact TS mirror of `reefHeight()` in `reef.vert.glsl` so 3D props sit flush on the bed. */
export function reefBedHeight(x: number, z: number): number {
  const shelf = Math.sin(x * 0.017 + 0.4) * Math.cos(z * 0.015 - 0.3) * 2.1;
  const bank = Math.sin((x + z) * 0.031 + 1.2) * Math.cos((x - z) * 0.024) * 1.1;
  const micro = Math.sin(x * 0.085 - z * 0.07) * 0.32 + Math.cos(x * 0.14 + z * 0.11) * 0.16;
  return Math.min(-2.5, Math.max(-10.5, -5.6 + shelf + bank + micro));
}

function hash2(ix: number, iz: number, salt: number): number {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function makeReefStoneGeo(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = fbm(x * 1.6 + 3.1, z * 1.6 + y * 1.1, 41, 3);
    const r = 0.72 + 0.56 * n;
    // Broad flat-topped reef boulder.
    p.setXYZ(i, x * r * 1.25, y * r * 0.58, z * r * 1.1);
  }
  g.computeVertexNormals();
  return g;
}

function makeBrainCoralGeo(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.7, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const lobe = 0.9 + 0.14 * Math.sin(x * 11 + z * 9) * Math.cos(z * 11 - x * 7);
    p.setXYZ(i, x * lobe, y * lobe * 0.85, z * lobe);
  }
  g.computeVertexNormals();
  return g;
}

function makeBranchCoralGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const arms = 6;
  for (let i = 0; i < arms; i++) {
    const angle = (i / arms) * Math.PI * 2 + (i % 2) * 0.35;
    const tilt = 0.38 + (i % 3) * 0.14;
    const len = 0.72 + (i % 2) * 0.24;
    const branch = new THREE.CylinderGeometry(0.035, 0.085, len, 6, 1);
    branch.translate(0, len * 0.5, 0);
    branch.rotateZ(tilt);
    branch.rotateY(angle);
    parts.push(branch);
    // Secondary fork near the tip.
    const fork = new THREE.CylinderGeometry(0.025, 0.055, len * 0.45, 5, 1);
    fork.translate(0, len * 0.22, 0);
    fork.rotateZ(-0.45);
    fork.translate(0, len * 0.55, 0);
    fork.rotateZ(tilt);
    fork.rotateY(angle);
    parts.push(fork);
  }
  const merged = mergeGeometries(parts, false)!;
  for (const part of parts) part.dispose();
  merged.computeVertexNormals();
  return merged;
}

function makeSeaFanGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.PlaneGeometry(0.32, 0.95, 2, 4);
    blade.translate(0, 0.475, 0);
    blade.rotateY((i / 4) * Math.PI + i * 0.2);
    blade.rotateZ((i - 1.5) * 0.12);
    parts.push(blade);
  }
  const merged = mergeGeometries(parts, false)!;
  for (const part of parts) part.dispose();
  merged.computeVertexNormals();
  return merged;
}

const CORAL_PALETTE = [
  new THREE.Color(0xd96b43), // reef coral orange
  new THREE.Color(0xd9598a), // tropical pink
  new THREE.Color(0xd19f3b), // golden brain coral
  new THREE.Color(0x4cb8a7), // seafoam teal
  new THREE.Color(0x9a6ec4), // reef violet
  new THREE.Color(0xe0895c), // staghorn peach
];

const STONE_PALETTE = [
  new THREE.Color(0x4f573d), // mossy forest-lagoon boulder
  new THREE.Color(0x5c5a47), // weathered limestone
  new THREE.Color(0x3f4b34), // dark algae-covered rock
  new THREE.Color(0x686352), // warm reef stone
];

const FAN_PALETTE = [
  new THREE.Color(0x235937),
  new THREE.Color(0x31663e),
  new THREE.Color(0x6e5938),
  new THREE.Color(0x386e56),
];

export class ReefSeafloor extends THREE.Group {
  private readonly bedMesh: THREE.Mesh;
  private readonly bedMaterial: THREE.RawShaderMaterial;
  private readonly stones: THREE.InstancedMesh;
  private readonly mounds: THREE.InstancedMesh;
  private readonly branches: THREE.InstancedMesh;
  private readonly fans: THREE.InstancedMesh;
  private readonly propsMaterial: THREE.MeshLambertMaterial;
  private readonly fanMaterial: THREE.MeshLambertMaterial;
  private readonly timeUniform = { value: 0 };

  private lastCellX = NaN;
  private lastCellZ = NaN;
  private lastOctant = NaN;

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly projView = new THREE.Matrix4();
  private readonly cellBox = new THREE.Box3();

  constructor() {
    super();
    this.name = "ReefSeafloor";

    // 1. Endless camera-snapped coral sand & reef shelf bed.
    const bedGeo = new THREE.PlaneGeometry(BED_SIZE, BED_SIZE, BED_SEGS, BED_SEGS);
    bedGeo.rotateX(-Math.PI / 2);
    bedGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -6, 0), BED_SIZE);

    this.bedMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: reefVert,
      fragmentShader: withCommon(reefFrag),
      uniforms: {
        uOrigin: { value: new THREE.Vector2() },
        uSky: { value: null },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunIntensity: { value: 1.5 },
        uSunElevation: { value: 1 },
        uTime: { value: 0 },
        uLinearOut: { value: 0 },
      },
    });
    this.bedMesh = new THREE.Mesh(bedGeo, this.bedMaterial);
    this.bedMesh.name = "ReefBed";
    this.bedMesh.frustumCulled = false;
    this.bedMesh.userData.castsWaterDepth = true;
    this.add(this.bedMesh);

    // 2. Lightweight caustics-lit Lambert materials (skips IBL cubemap cost in ScenePass).
    this.propsMaterial = this.withCaustics(
      new THREE.MeshLambertMaterial({
        name: "reef-props",
        color: 0xffffff,
      }),
      false,
    );
    this.fanMaterial = this.withCaustics(
      new THREE.MeshLambertMaterial({
        name: "reef-fans",
        color: 0xffffff,
        side: THREE.DoubleSide,
      }),
      true,
    );

    const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material, maxCount: number, name: string): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(geo, mat, maxCount);
      m.name = name;
      m.frustumCulled = false;
      m.userData.castsWaterDepth = true;
      this.add(m);
      return m;
    };

    this.stones = makeInst(makeReefStoneGeo(), this.propsMaterial, TOTAL_CELLS * STONES_PER_CELL, "ReefStones");
    this.mounds = makeInst(makeBrainCoralGeo(), this.propsMaterial, TOTAL_CELLS * MOUNDS_PER_CELL, "BrainCorals");
    this.branches = makeInst(makeBranchCoralGeo(), this.propsMaterial, TOTAL_CELLS * BRANCHES_PER_CELL, "BranchCorals");
    this.fans = makeInst(makeSeaFanGeo(), this.fanMaterial, TOTAL_CELLS * FANS_PER_CELL, "SeaFans");
    // Populate instances and instanceColor immediately so renderer.compile compiles with USE_INSTANCING_COLOR.
    this.lastCellX = 0;
    this.lastCellZ = 0;
    this.rebuildInstances(0, 0);
  }

  /** Inject animated underwater sun caustics (and current sway for sea fans). */
  private withCaustics(mat: THREE.MeshLambertMaterial, sway: boolean): THREE.MeshLambertMaterial {
    const timeU = this.timeUniform;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uReefTime = timeU;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uReefTime;\nvarying vec2 vReefXZ;")
        .replace(
          "#include <project_vertex>",
          `vec4 reefW = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  reefW = instanceMatrix * reefW;
#endif
vReefXZ = ( modelMatrix * reefW ).xz;
${sway ? "float sh = clamp( transformed.y, 0.0, 1.0 ); reefW.x += sin( uReefTime * 1.6 + vReefXZ.x * 0.5 + vReefXZ.y * 0.4 ) * 0.14 * sh * sh;" : ""}
vec4 mvPosition = modelViewMatrix * reefW;
gl_Position = projectionMatrix * mvPosition;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform float uReefTime;
varying vec2 vReefXZ;
float reefHash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float reefVNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(reefHash21(i), reefHash21(i + vec2(1.0, 0.0)), u.x),
             mix(reefHash21(i + vec2(0.0, 1.0)), reefHash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float reefCausticLayer(vec2 uv, float t) {
  vec2 w = uv + 0.35 * vec2(sin(uv.y * 3.1 + t * 0.9), sin(uv.x * 2.7 - t * 0.7));
  float ridge = 1.0 - abs(reefVNoise(w * 4.0) - 0.5) * 2.0;
  return pow(clamp(ridge, 0.0, 1.0), 5.0);
}`,
        )
        .replace(
          "#include <dithering_fragment>",
          `vec2 cu = vReefXZ * 0.32;
float ca = reefCausticLayer(cu, uReefTime);
float cb = reefCausticLayer(cu * 1.7 + vec2(3.1, 7.3), -uReefTime * 1.3);
float cWeb = ca * cb * 8.0 + (ca + cb) * 0.2;
gl_FragColor.rgb *= 1.0 + min(cWeb, 2.2) * 0.55;
#include <dithering_fragment>`,
        );
    };
    mat.customProgramCacheKey = () => `reef-caustics-${sway ? "sway" : "solid"}`;
    return mat;
  }

  setParams(p: OceanParams): void {
    (this.bedMaterial.uniforms.uSunIntensity as THREE.IUniform).value = p.sun.intensity;
  }

  update(camera: THREE.Camera, sky: Sky, time: number): void {
    this.timeUniform.value = time;

    const u = this.bedMaterial.uniforms;
    (u.uSky as THREE.IUniform).value = sky.cubemap;
    ((u.uSunDir as THREE.IUniform).value as THREE.Vector3).copy(sky.sunDirection);
    (u.uSunElevation as THREE.IUniform).value = sky.sunDirection.y;
    (u.uTime as THREE.IUniform).value = time;

    // Focus the seabed & 3D coral cells ahead of where the camera/boat is looking.
    camera.getWorldDirection(this.tmpDir);
    const flatLen = Math.hypot(this.tmpDir.x, this.tmpDir.z) || 1;
    const focusX = camera.position.x + (this.tmpDir.x / flatLen) * 38;
    const focusZ = camera.position.z + (this.tmpDir.z / flatLen) * 38;
    const [ox, oz] = snapCamera(focusX, focusZ, BED_CELL);
    ((u.uOrigin as THREE.IUniform).value as THREE.Vector2).set(ox, oz);

    // Refresh instanced reef rocks & corals only when crossing a cell or rotating view sector,
    // loading ONLY the chunks inside the user's current view frustum.
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);

    const cellX = Math.floor(focusX / GRID_CELL);
    const cellZ = Math.floor(focusZ / GRID_CELL);
    const octant = Math.round(Math.atan2(this.tmpDir.x, this.tmpDir.z) / (Math.PI / 8));
    if (cellX !== this.lastCellX || cellZ !== this.lastCellZ || octant !== this.lastOctant) {
      this.lastCellX = cellX;
      this.lastCellZ = cellZ;
      this.lastOctant = octant;
      this.rebuildInstances(cellX, cellZ, true);
    }
  }

  private rebuildInstances(centerX: number, centerZ: number, frustumFilter = false): void {
    let iStone = 0;
    let iMound = 0;
    let iBranch = 0;
    let iFan = 0;

    const place = (
      mesh: THREE.InstancedMesh,
      idx: number,
      x: number,
      y: number,
      z: number,
      rx: number,
      ry: number,
      rz: number,
      sx: number,
      sy: number,
      sz: number,
      col: THREE.Color,
    ): void => {
      this.tmpEuler.set(rx, ry, rz);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.set(sx, sy, sz);
      this.tmpPos.set(x, y, z);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      mesh.setMatrixAt(idx, this.tmpMat);
      mesh.setColorAt(idx, col);
    };

    for (let dz = -GRID_HALF; dz <= GRID_HALF; dz++) {
      for (let dx = -GRID_HALF; dx <= GRID_HALF; dx++) {
        const cx = centerX + dx;
        const cz = centerZ + dz;
        const baseX = cx * GRID_CELL;
        const baseZ = cz * GRID_CELL;
        if (frustumFilter && (Math.abs(dx) > 0 || Math.abs(dz) > 0)) {
          this.cellBox.min.set(baseX, -11, baseZ);
          this.cellBox.max.set(baseX + GRID_CELL, -1.5, baseZ + GRID_CELL);
          if (!this.frustum.intersectsBox(this.cellBox)) continue;
        }

        // Reef stones / coral boulders (keep peak safely below -1.8 m).
        for (let k = 0; k < STONES_PER_CELL; k++) {
          const rx = hash2(cx, cz, 10 + k * 7);
          const rz = hash2(cx, cz, 11 + k * 7);
          const x = baseX + rx * GRID_CELL;
          const z = baseZ + rz * GRID_CELL;
          const y = reefBedHeight(x, z);
          if (y < -8.2) continue;
          const s = 0.75 + hash2(cx, cz, 12 + k * 7) * 1.4;
          const topCap = Math.min(s * 0.6, Math.max(0.35, -1.9 - y));
          const col = STONE_PALETTE[Math.floor(hash2(cx, cz, 13 + k * 7) * STONE_PALETTE.length)]!;
          place(this.stones, iStone++, x, y - 0.15, z, 0.1 * rx, rx * 6.28, 0.1 * rz, s, topCap, s * 0.9, col);
        }

        // Brain & dome corals clustered on shallower reef banks.
        for (let k = 0; k < MOUNDS_PER_CELL; k++) {
          const rx = hash2(cx, cz, 40 + k * 7);
          const rz = hash2(cx, cz, 41 + k * 7);
          const x = baseX + rx * GRID_CELL;
          const z = baseZ + rz * GRID_CELL;
          const y = reefBedHeight(x, z);
          if (y < -7.4) continue;
          const s = 0.55 + hash2(cx, cz, 42 + k * 7) * 1.1;
          const col = CORAL_PALETTE[Math.floor(hash2(cx, cz, 43 + k * 7) * CORAL_PALETTE.length)]!;
          place(this.mounds, iMound++, x, y - 0.08, z, 0, rx * 6.28, 0, s, s * 0.85, s, col);
        }

        // Branching staghorn corals.
        for (let k = 0; k < BRANCHES_PER_CELL; k++) {
          const rx = hash2(cx, cz, 70 + k * 7);
          const rz = hash2(cx, cz, 71 + k * 7);
          const x = baseX + rx * GRID_CELL;
          const z = baseZ + rz * GRID_CELL;
          const y = reefBedHeight(x, z);
          if (y < -6.8) continue;
          const s = 0.65 + hash2(cx, cz, 72 + k * 7) * 0.9;
          const col = CORAL_PALETTE[Math.floor(hash2(cx, cz, 73 + k * 7) * CORAL_PALETTE.length)]!;
          place(this.branches, iBranch++, x, y - 0.05, z, 0, rx * 6.28, 0, s, s, s, col);
        }

        // Sea fans & kelp tufts.
        for (let k = 0; k < FANS_PER_CELL; k++) {
          const rx = hash2(cx, cz, 100 + k * 7);
          const rz = hash2(cx, cz, 101 + k * 7);
          const x = baseX + rx * GRID_CELL;
          const z = baseZ + rz * GRID_CELL;
          const y = reefBedHeight(x, z);
          if (y < -8.0) continue;
          const s = 0.7 + hash2(cx, cz, 102 + k * 7) * 0.95;
          const col = FAN_PALETTE[Math.floor(hash2(cx, cz, 103 + k * 7) * FAN_PALETTE.length)]!;
          place(this.fans, iFan++, x, y - 0.04, z, 0, rx * 6.28, 0, s, s, s, col);
        }
      }
    }

    const finalize = (m: THREE.InstancedMesh, count: number): void => {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    };
    finalize(this.stones, iStone);
    finalize(this.mounds, iMound);
    finalize(this.branches, iBranch);
    finalize(this.fans, iFan);
  }

  dispose(): void {
    this.bedMesh.geometry.dispose();
    this.bedMaterial.dispose();
    for (const m of [this.stones, this.mounds, this.branches, this.fans]) {
      m.geometry.dispose();
      m.dispose();
    }
    this.propsMaterial.dispose();
    this.fanMaterial.dispose();
  }
}
