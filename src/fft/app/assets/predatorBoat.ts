/**
 * Photorealistic twin-outboard center-console boat ("Predator 435P") built
 * with multi-station lofted hull geometry, crisp procedural PBR decals,
 * animated twin outboards & helm controls, and crew figures at the console.
 *
 * Coordinate frame matches `Ship` / `HullPhysics`:
 *   bow toward −Z, stern toward +Z, starboard +X, waterline y = 0.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { HullDimensions } from "../ship/hullPhysics";
import type { LoadedShip } from "./shipLoader";

export interface PredatorRig {
  props: THREE.Object3D[];
  wheel: THREE.Object3D;
  throttles: THREE.Object3D;
  outboards: THREE.Object3D[];
  crew: THREE.Object3D[];
  flexible: THREE.Object3D[];
  flames: THREE.Object3D[];
}

/** Batch sibling meshes with the same material, leaving moving groups intact. */
function mergeStaticMeshes(parent: THREE.Object3D): void {
  const groups = new Map<THREE.Material, THREE.Mesh[]>();
  for (const child of parent.children) {
    if (!(child instanceof THREE.Mesh) || Array.isArray(child.material)) continue;
    const list = groups.get(child.material) ?? [];
    list.push(child);
    groups.set(child.material, list);
  }
  for (const [material, meshes] of groups) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((mesh) => {
      mesh.updateMatrix();
      const copy = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      copy.applyMatrix4(mesh.matrix);
      for (const name of Object.keys(copy.attributes)) if (!["position", "normal", "uv"].includes(name)) copy.deleteAttribute(name);
      if (!copy.getAttribute("normal")) copy.computeVertexNormals();
      if (!copy.getAttribute("uv")) copy.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(copy.getAttribute("position").count * 2), 2));
      return copy;
    });
    const geometry = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    if (!geometry) continue;
    for (const mesh of meshes) {
      parent.remove(mesh);
      mesh.geometry.dispose();
    }
    parent.add(new THREE.Mesh(geometry, material));
  }
}

function makeHullSideTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const g = c.getContext("2d")!;

  // Upper fiberglass gelcoat (top ~35% of UV v) and deep navy-slate topside.
  g.fillStyle = "#e8ecef";
  g.fillRect(0, 0, 1024, 512);

  // Dark navy/charcoal lower hull wrap.
  const grad = g.createLinearGradient(0, 150, 0, 512);
  grad.addColorStop(0, "#243447");
  grad.addColorStop(0.55, "#192534");
  grad.addColorStop(1, "#101822");
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(0, 170);
  g.lineTo(1024, 150);
  g.lineTo(1024, 512);
  g.lineTo(0, 512);
  g.closePath();
  g.fill();

  // Crisp silver/white sheer accent stripe.
  g.fillStyle = "#c9d2db";
  g.beginPath();
  g.moveTo(0, 162);
  g.lineTo(1024, 142);
  g.lineTo(1024, 154);
  g.lineTo(0, 174);
  g.closePath();
  g.fill();

  // Angled sporty aft accent panel (matching the photo's white aft flank).
  g.fillStyle = "#e4e8ec";
  g.beginPath();
  g.moveTo(640, 150);
  g.lineTo(1024, 146);
  g.lineTo(1024, 420);
  g.lineTo(540, 420);
  g.closePath();
  g.fill();

  // Dark hull lettering on the aft white flank.
  g.fillStyle = "#202a36";
  g.font = "700 34px system-ui, -apple-system, sans-serif";
  g.fillText("PREDATOR", 690, 232);
  g.font = "800 44px system-ui, -apple-system, sans-serif";
  g.fillText("435P", 708, 286);

  // Subtle chine shadow/waterline grime near bottom.
  const grime = g.createLinearGradient(0, 390, 0, 512);
  grime.addColorStop(0, "rgba(0,0,0,0)");
  grime.addColorStop(1, "rgba(12,18,16,0.45)");
  g.fillStyle = grime;
  g.fillRect(0, 390, 1024, 122);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeOutboardCowlingTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d")!;

  const body = g.createLinearGradient(0, 0, 0, 512);
  body.addColorStop(0, "#353a42");
  body.addColorStop(0.5, "#23272e");
  body.addColorStop(1, "#181b20");
  g.fillStyle = body;
  g.fillRect(0, 0, 512, 512);

  // Silver & red swept graphics matching twin outboards in photo.
  g.fillStyle = "#cfd5dc";
  g.beginPath();
  g.moveTo(40, 190);
  g.lineTo(472, 130);
  g.lineTo(472, 235);
  g.lineTo(40, 270);
  g.closePath();
  g.fill();

  g.fillStyle = "#b52828";
  g.beginPath();
  g.moveTo(40, 245);
  g.lineTo(472, 210);
  g.lineTo(472, 248);
  g.lineTo(40, 275);
  g.closePath();
  g.fill();

  // Rear chrome/grey intake louvre badge.
  g.fillStyle = "#484e58";
  g.fillRect(160, 85, 192, 42);
  g.fillStyle = "#aeb6c2";
  g.font = "700 26px system-ui, sans-serif";
  g.textAlign = "center";
  g.fillText("250", 256, 116);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeTransomRegTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#e6eaee";
  g.fillRect(0, 0, 512, 256);
  g.strokeStyle = "#b8c0c8";
  g.lineWidth = 4;
  g.strokeRect(18, 18, 476, 220);
  g.fillStyle = "#2b3642";
  g.font = "700 26px monospace";
  g.fillText("LN 7482 CT", 34, 62);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDeckTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#cfd5da";
  g.fillRect(0, 0, 256, 256);
  // Subtle non-slip diamond stipple.
  g.fillStyle = "rgba(95, 106, 118, 0.22)";
  for (let y = 0; y < 256; y += 6) {
    for (let x = (y % 12 === 0 ? 0 : 3); x < 256; x += 6) {
      g.fillRect(x, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePatternShirtTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#b89b78";
  g.fillRect(0, 0, 256, 256);
  const tones = ["#6d4c37", "#3f3830", "#d4be9e", "#8f6548"];
  for (let i = 0; i < 160; i++) {
    const x = ((i * 73) % 256);
    const y = ((i * 139) % 256);
    g.fillStyle = tones[i % tones.length]!;
    g.beginPath();
    g.ellipse(x, y, 14 + (i % 9), 8 + (i % 7), (i * 0.7) % Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Lofted deep-V open center-console hull outer shell (u along length, v across half-section). */
function buildOuterHullGeometry(length: number, beam: number, draft: number): THREE.BufferGeometry {
  const stations = 16;
  const halfBeam = beam * 0.5;
  // Each cross-section from keel -> chine -> sheer (port to starboard: 9 points).
  const ringPts = 9;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= stations; i++) {
    const t = i / stations; // 0 = bow (-L/2), 1 = stern (+L/2)
    const z = -length * 0.5 + t * length;
    // Beam envelope: sharp V bow flaring smoothly to wide stern.
    const bw = Math.pow(Math.sin(Math.min(1, t * 1.15) * (Math.PI * 0.5)), 0.72);
    const w = Math.max(0.03, bw * halfBeam);
    const chineW = w * 0.86;
    const keelY = -draft * (0.65 + 0.35 * Math.sin(Math.min(1, t * 1.4) * Math.PI * 0.5));
    const chineY = -0.18 + 0.14 * (1 - t);
    const sheerY = 0.72 + 0.24 * Math.pow(1 - t, 1.8);

    const profile: [number, number][] = [
      [-w, sheerY],
      [-chineW * 1.03, (sheerY + chineY) * 0.5],
      [-chineW, chineY],
      [-chineW * 0.48, (keelY + chineY) * 0.55],
      [0, keelY],
      [chineW * 0.48, (keelY + chineY) * 0.55],
      [chineW, chineY],
      [chineW * 1.03, (sheerY + chineY) * 0.5],
      [w, sheerY],
    ];

    for (let j = 0; j < ringPts; j++) {
      const [px, py] = profile[j]!;
      pos.push(px, py, z);
      // Map v from sheer (0.25) down to keel (0.98) for the hull wrap texture.
      const sideFrac = Math.abs(j - 4) / 4; // 0 keel, 1 sheer
      uv.push(t, 0.96 - sideFrac * 0.68);
    }
  }

  for (let i = 0; i < stations; i++) {
    for (let j = 0; j < ringPts - 1; j++) {
      const a = i * ringPts + j;
      const b = a + 1;
      const c = a + ringPts;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  // Close the flat stern transom.
  const sternBase = stations * ringPts;
  const sternCenter = pos.length / 3;
  pos.push(0, 0.2, length * 0.5);
  uv.push(0.98, 0.45);
  for (let j = 0; j < ringPts - 1; j++) {
    idx.push(sternBase + j, sternCenter, sternBase + j + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Smooth gunwale rim & deck floor matching the hull stations. */
function buildCockpitDeckAndGunwales(length: number, beam: number): {
  gunwale: THREE.BufferGeometry;
  deck: THREE.BufferGeometry;
} {
  const stations = 16;
  const halfBeam = beam * 0.5;
  const gPos: number[] = [];
  const gIdx: number[] = [];
  const dPos: number[] = [];
  const dUv: number[] = [];
  const dIdx: number[] = [];

  for (let i = 0; i <= stations; i++) {
    const t = i / stations;
    const z = -length * 0.5 + t * length;
    const bw = Math.pow(Math.sin(Math.min(1, t * 1.15) * (Math.PI * 0.5)), 0.72);
    const w = Math.max(0.03, bw * halfBeam);
    const innerW = Math.max(0.01, w - (t < 0.2 ? 0.14 : 0.2));
    const sheerY = 0.72 + 0.24 * Math.pow(1 - t, 1.8);
    const floorY = t < 0.32 ? 0.52 : 0.18;

    // 4 points per ring: port outer sheer -> port inner -> port floor -> starboard floor -> starboard inner -> starboard outer sheer
    const ring: [number, number][] = [
      [-w, sheerY],
      [-innerW, sheerY],
      [-innerW, floorY],
      [innerW, floorY],
      [innerW, sheerY],
      [w, sheerY],
    ];
    for (const [px, py] of ring) gPos.push(px, py, z);

    // Separate flat deck strip for textured non-slip floor.
    dPos.push(-innerW, floorY + 0.005, z, innerW, floorY + 0.005, z);
    dUv.push(0, t, 1, t);
  }

  for (let i = 0; i < stations; i++) {
    for (let j = 0; j < 5; j++) {
      if (j === 2) continue; // skip floor span (rendered by textured deck mesh)
      const a = i * 6 + j;
      const b = a + 1;
      const c = a + 6;
      const d = c + 1;
      gIdx.push(a, b, c, b, d, c);
    }
    const da = i * 2;
    const db = da + 1;
    const dc = da + 2;
    const dd = dc + 1;
    dIdx.push(da, dc, db, db, dc, dd);
  }

  const gunwale = new THREE.BufferGeometry();
  gunwale.setAttribute("position", new THREE.Float32BufferAttribute(gPos, 3));
  gunwale.setIndex(gIdx);
  gunwale.computeVertexNormals();

  const deck = new THREE.BufferGeometry();
  deck.setAttribute("position", new THREE.Float32BufferAttribute(dPos, 3));
  deck.setAttribute("uv", new THREE.Float32BufferAttribute(dUv, 2));
  deck.setIndex(dIdx);
  deck.computeVertexNormals();

  return { gunwale, deck };
}

function makeHumanCrew(opts: {
  shirtMat: THREE.Material;
  shortsMat: THREE.Material;
  skinMat: THREE.Material;
  hatMat: THREE.Material;
  armPose: "wheel" | "rail";
  scale?: number;
  seated?: boolean;
}): THREE.Group {
  const g = new THREE.Group();
  const s = opts.scale ?? 1;
  g.scale.setScalar(s);

  // Legs + shoes standing on deck (y = 0 at soles).
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.056, 0.42, 8), opts.skinMat);
    leg.position.set(side * 0.11, opts.seated ? 0.48 : 0.25, opts.seated ? -0.40 : 0);
    g.add(leg);
    const shortLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.075, 0.34, 8), opts.shortsMat);
    shortLeg.position.set(side * 0.11, opts.seated ? 0.80 : 0.62, opts.seated ? -0.19 : 0);
    if (opts.seated) shortLeg.rotation.x = Math.PI / 2;
    g.add(shortLeg);
  }
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.22), opts.shortsMat);
  pelvis.position.set(0, 0.84, 0);
  g.add(pelvis);

  // Torso (broad shoulders tapering to waist).
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.54, 10), opts.shirtMat);
  torso.scale.set(1.08, 1, 0.68);
  torso.position.set(0, 1.18, 0);
  g.add(torso);

  // Neck + head + cap/hat.
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.1, 8), opts.skinMat);
  neck.position.set(0, 1.48, 0);
  g.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), opts.skinMat);
  head.position.set(0, 1.6, -0.01);
  g.add(head);

  const crown = new THREE.Mesh(new THREE.SphereGeometry(0.116, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56), opts.hatMat);
  crown.position.set(0, 1.615, -0.01);
  g.add(crown);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.12, 0.02, 10, 1, false, -0.8, 1.6), opts.hatMat);
  brim.position.set(0, 1.62, -0.09);
  brim.rotation.x = 0.12;
  g.add(brim);

  // Arms reaching forward toward helm wheel or console grab rail.
  for (const side of [-1, 1]) {
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.3, 8), opts.shirtMat);
    const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.036, 0.28, 8), opts.skinMat);
    if (opts.armPose === "wheel") {
      upper.position.set(side * 0.23, 1.30, -0.1);
      upper.rotation.set(0.75, 0, side * -0.18);
      fore.position.set(side * 0.18, 1.16, -0.30);
      fore.rotation.set(1.25, 0, side * 0.12);
    } else {
      upper.position.set(side * 0.23, 1.28, -0.06);
      upper.rotation.set(0.5, 0, side * -0.15);
      fore.position.set(side * 0.21, 1.12, -0.22);
      fore.rotation.set(1.05, 0, side * 0.08);
    }
    g.add(upper, fore);
  }
  return g;
}

/** Reuse the helm figures at the reference boat's seat anchors in one draw. */
export function buildSeatedCrew(seats: readonly (readonly [number, number, number])[]): THREE.Mesh {
  const material = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  const skin = material(0xc99674), shirts = [material(0xe6e9ed), material(0x456b87)];
  const shorts = [material(0x2b333d), material(0x3b3d42)], hats = [material(0x727880), material(0xd4a442)];
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < seats.length; i++) {
    const seat = seats[i]!, n = i % 2;
    const person = makeHumanCrew({ shirtMat: shirts[n]!, shortsMat: shorts[n]!, skinMat: skin,
      hatMat: hats[n]!, armPose: n ? "rail" : "wheel", seated: true });
    person.position.set(seat[0], seat[1] - 0.80, seat[2]);
    if (n) person.rotation.y = 0.15;
    person.updateMatrixWorld(true);
    person.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      const geometry = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      geometry.applyMatrix4(o.matrixWorld);
      for (const name of Object.keys(geometry.attributes)) if (name !== "position" && name !== "normal") geometry.deleteAttribute(name);
      const color = (o.material as THREE.MeshStandardMaterial).color;
      const colors = new Float32Array(geometry.getAttribute("position").count * 3);
      for (let j = 0; j < colors.length; j += 3) { colors[j] = color.r; colors[j + 1] = color.g; colors[j + 2] = color.b; }
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      parts.push(geometry);
      o.geometry.dispose();
    });
  }
  for (const mat of [skin, ...shirts, ...shorts, ...hats]) mat.dispose();
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!geometry) throw new Error("Could not merge seated crew");
  const crew = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  crew.name = "Seated helm crew";
  crew.castShadow = crew.receiveShadow = true;
  crew.userData.castsWaterDepth = true;
  return crew;
}

/** Build the twin-outboard Predator 435P center-console boat + animation rig. */
export function buildPredatorBoat(dims: HullDimensions = { length: 7.8, beam: 2.55, draft: 0.58 }): LoadedShip & { rig: PredatorRig } {
  const { length, beam, draft } = dims;
  const root = new THREE.Group();
  root.name = "Predator435P";

  const textures: THREE.Texture[] = [];
  const keepTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  const hullTex = keepTex(makeHullSideTexture());
  const outboardTex = keepTex(makeOutboardCowlingTexture());
  const regTex = keepTex(makeTransomRegTexture());
  const deckTex = keepTex(makeDeckTexture());
  const shirtPatternTex = keepTex(makePatternShirtTexture());

  const matHull = new THREE.MeshStandardMaterial({ map: hullTex, roughness: 0.24, metalness: 0.08, envMapIntensity: 1.3 });
  // Darken the wetted gelcoat and narrow its reflection near the waterline.
  matHull.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vHullHeight;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHullHeight = position.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vHullHeight;")
      .replace("#include <color_fragment>", "#include <color_fragment>\nfloat hullWet = 1.0 - smoothstep(0.02, 0.23, vHullHeight);\ndiffuseColor.rgb *= mix(1.0, 0.72, hullWet);")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, hullWet);");
  };
  matHull.customProgramCacheKey = () => "wet-center-console-hull";
  const matWhiteGlass = new THREE.MeshStandardMaterial({ color: 0xe7ebef, roughness: 0.26, metalness: 0.04, envMapIntensity: 1.15 });
  const matDeck = new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.85, metalness: 0.02 });
  const matTrim = new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.55, metalness: 0.2 });
  const matSteel = new THREE.MeshStandardMaterial({ color: 0xd0d7df, roughness: 0.18, metalness: 0.9, envMapIntensity: 1.4 });
  const matBlueVinyl = new THREE.MeshStandardMaterial({ color: 0x20476e, roughness: 0.55, metalness: 0.02 });
  const matWhiteVinyl = new THREE.MeshStandardMaterial({ color: 0xeaeef2, roughness: 0.52, metalness: 0.02 });
  const matOutboard = new THREE.MeshStandardMaterial({ map: outboardTex, roughness: 0.28, metalness: 0.45, envMapIntensity: 1.3 });
  const matLowerUnit = new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.35, metalness: 0.6 });
  const matTransomBox = new THREE.MeshStandardMaterial({ map: regTex, roughness: 0.32, metalness: 0.05 });
  const matScreen = new THREE.MeshStandardMaterial({ color: 0x0b1a26, emissive: 0x154d75, emissiveIntensity: 0.7, roughness: 0.15 });
  const matWindscreen = new THREE.MeshStandardMaterial({
    color: 0x1b2d3c,
    roughness: 0.08,
    metalness: 0.15,
    transparent: true,
    opacity: 0.55,
  });

  // 1. Hull, gunwales & non-slip cockpit deck.
  const outerHull = new THREE.Mesh(buildOuterHullGeometry(length, beam, draft), matHull);
  const { gunwale, deck } = buildCockpitDeckAndGunwales(length, beam);
  const gunwaleMesh = new THREE.Mesh(gunwale, matWhiteGlass);
  const deckMesh = new THREE.Mesh(deck, matDeck);
  root.add(outerHull, gunwaleMesh, deckMesh);

  // Sheer rub-rail along port & starboard.
  for (const side of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const z = -length * 0.5 + t * length;
      const bw = Math.pow(Math.sin(Math.min(1, t * 1.15) * (Math.PI * 0.5)), 0.72);
      const w = Math.max(0.03, bw * beam * 0.5);
      const sheerY = 0.72 + 0.24 * Math.pow(1 - t, 1.8);
      pts.push(new THREE.Vector3(side * w, sheerY, z));
    }
    const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.036, 6, false), matTrim);
    root.add(rail);
  }

  // 2. Aft Transom Rigging / Livewell Box (white box ahead of outboards).
  const aftBox = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.72, 1.05), matTransomBox);
  aftBox.position.set(0, 0.54, length * 0.5 - 0.65);
  const aftLid = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.06, 0.92), matWhiteGlass);
  aftLid.position.set(0, 0.92, length * 0.5 - 0.65);
  root.add(aftBox, aftLid);

  // 3. Twin High-Horsepower Outboard Engines mounted at transom.
  const props: THREE.Object3D[] = [];
  const outboards: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    const eng = new THREE.Group();
    eng.position.set(side * 0.44, 0.55, length * 0.5 + 0.18);

    // Sculpted upper cowling.
    const cowl = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.74, 0.86), matOutboard);
    cowl.position.set(0, 0.34, 0.26);
    const cowlTop = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 8), matOutboard);
    cowlTop.scale.set(0.78, 0.45, 1.28);
    cowlTop.position.set(0, 0.68, 0.26);
    eng.add(cowl, cowlTop);

    // Mounting bracket + lower shaft + torpedo gearcase.
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.42, 0.26), matLowerUnit);
    bracket.position.set(0, 0.02, -0.14);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.76, 0.34), matLowerUnit);
    shaft.position.set(0, -0.36, 0.16);
    const bullet = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.04, 0.48, 10), matLowerUnit);
    bullet.rotation.x = Math.PI / 2;
    bullet.position.set(0, -0.72, 0.22);
    eng.add(bracket, shaft, bullet);

    // Spinning 3-blade stainless propeller.
    const propGroup = new THREE.Group();
    propGroup.position.set(0, -0.72, 0.48);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 8), matSteel);
    hub.rotation.x = Math.PI / 2;
    propGroup.add(hub);
    for (let b = 0; b < 3; b++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.22, 0.015), matSteel);
      const ang = (b / 3) * Math.PI * 2;
      blade.position.set(Math.cos(ang) * 0.11, Math.sin(ang) * 0.11, 0);
      blade.rotation.set(0.35, 0, ang);
      propGroup.add(blade);
    }
    eng.add(propGroup);
    props.push(propGroup);
    outboards.push(eng);
    root.add(eng);
  }

  // 4. Leaning Post Bench + Cooler Base (between crew and aft box).
  const cooler = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.42, 0.56), matWhiteGlass);
  cooler.position.set(0, 0.39, 1.38);
  const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.14, 0.52), matWhiteVinyl);
  seatCushion.position.set(0, 0.88, 1.35);
  const backRest = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.30, 0.14), matBlueVinyl);
  backRest.position.set(0, 1.18, 1.56);
  const backTrim = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.08, 0.15), matWhiteVinyl);
  backTrim.position.set(0, 1.02, 1.56);
  root.add(cooler, seatCushion, backRest, backTrim);

  // Stainless steel leaning post frame legs.
  for (const sx of [-0.52, 0.52]) {
    for (const sz of [1.14, 1.56]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.72, 6), matSteel);
      leg.position.set(sx, 0.54, sz);
      root.add(leg);
    }
  }

  // 5. Center Console Helm (steering wheel, dual MFD display, throttles, windscreen).
  const consoleBase = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.08, 0.86), matWhiteGlass);
  consoleBase.position.set(0, 0.72, -0.32);
  const dashHood = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.32, 0.42), matTrim);
  dashHood.position.set(0, 1.24, -0.14);
  dashHood.rotation.x = -0.35;
  const mfdScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.24), matScreen);
  mfdScreen.position.set(0.04, 1.26, 0.075);
  mfdScreen.rotation.x = -0.35;
  const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.36, 0.03), matWindscreen);
  windscreen.position.set(0, 1.50, -0.40);
  windscreen.rotation.x = -0.45;
  root.add(consoleBase, dashHood, mfdScreen, windscreen);

  // Stainless console grab rail.
  const railCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.56, 0.92, -0.05),
    new THREE.Vector3(-0.56, 1.56, -0.16),
    new THREE.Vector3(-0.52, 1.66, -0.42),
    new THREE.Vector3(0.52, 1.66, -0.42),
    new THREE.Vector3(0.56, 1.56, -0.16),
    new THREE.Vector3(0.56, 0.92, -0.05),
  ]);
  root.add(new THREE.Mesh(new THREE.TubeGeometry(railCurve, 24, 0.02, 6, false), matSteel));

  // Steering wheel (port side of helm).
  const wheel = new THREE.Group();
  wheel.position.set(-0.26, 1.16, 0.14);
  wheel.rotation.x = -0.45;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.018, 8, 18), matSteel);
  const hubW = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 8), matTrim);
  hubW.rotation.x = Math.PI / 2;
  wheel.add(rim, hubW);
  for (let s = 0; s < 3; s++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.17, 0.012), matSteel);
    const a = (s / 3) * Math.PI * 2;
    spoke.position.set(Math.cos(a) * 0.085, Math.sin(a) * 0.085, 0);
    spoke.rotation.z = a - Math.PI / 2;
    wheel.add(spoke);
  }
  root.add(wheel);

  // Twin chrome throttle levers.
  const throttles = new THREE.Group();
  throttles.position.set(0.06, 1.15, 0.10);
  for (const lx of [-0.03, 0.03]) {
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 6), matSteel);
    stick.position.set(lx, 0.07, 0);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 6), matTrim);
    knob.position.set(lx, 0.15, 0);
    throttles.add(stick, knob);
  }
  root.add(throttles);

  // Bow rails, stanchions, and mooring cleats.
  for (const side of [-1, 1]) {
    const points = [
      new THREE.Vector3(side * 0.14, 1.32, -length * 0.47),
      new THREE.Vector3(side * beam * 0.28, 1.32, -length * 0.36),
      new THREE.Vector3(side * beam * 0.43, 1.20, -length * 0.22),
      new THREE.Vector3(side * beam * 0.45, 1.02, -length * 0.10),
    ];
    root.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 16, 0.023, 6, false), matSteel));
    for (const point of points.slice(1)) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, point.y - 0.72, 6), matSteel);
      post.position.set(point.x, (point.y + 0.72) * 0.5, point.z);
      root.add(post);
    }
    for (const z of [-length * 0.25, length * 0.34]) {
      const cleat = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.045, 0.055), matSteel);
      cleat.position.set(side * beam * 0.43, 0.78, z);
      root.add(cleat);
    }
  }

  const flexible: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    const rod = new THREE.Group();
    rod.position.set(side * beam * 0.44, 0.80, length * 0.29);
    rod.rotation.z = -side * 0.16;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.85, 0.17), new THREE.Vector3(0, 1.85, 0.45),
    ]);
    rod.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.012, 5, false), matTrim));
    root.add(rod);
    flexible.push(rod);
  }
  const antenna = new THREE.Group();
  antenna.position.set(-0.52, 1.65, -0.42);
  const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.012, 1.0, 5), matWhiteGlass);
  whip.position.y = 0.5;
  antenna.add(whip);
  root.add(antenna);
  flexible.push(antenna);

  const flames: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 1, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x6dcfff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    flame.rotation.x = Math.PI / 2;
    flame.position.set(side * 0.44, -0.13, length * 0.5 + 0.85);
    flame.visible = false;
    root.add(flame);
    flames.push(flame);
  }

  // 6. Crew Figures Standing at Helm (Driver + Passenger matching the reference image).
  const matSkin = new THREE.MeshStandardMaterial({ color: 0xc99674, roughness: 0.72 });
  const matDriverShirt = new THREE.MeshStandardMaterial({ color: 0xe6e9ed, roughness: 0.85 });
  const matDriverHat = new THREE.MeshStandardMaterial({ color: 0x727880, roughness: 0.85 });
  const matDriverShorts = new THREE.MeshStandardMaterial({ color: 0x2b333d, roughness: 0.85 });
  const matPassShirt = new THREE.MeshStandardMaterial({ map: shirtPatternTex, roughness: 0.85 });
  const matPassHat = new THREE.MeshStandardMaterial({ color: 0xd4a442, roughness: 0.82 });
  const matPassShorts = new THREE.MeshStandardMaterial({ color: 0x3b3d42, roughness: 0.88 });

  const driver = makeHumanCrew({
    shirtMat: matDriverShirt,
    shortsMat: matDriverShorts,
    skinMat: matSkin,
    hatMat: matDriverHat,
    armPose: "wheel",
    scale: 1.02,
  });
  driver.position.set(-0.28, 0.18, 0.56);
  root.add(driver);

  const passenger = makeHumanCrew({
    shirtMat: matPassShirt,
    shortsMat: matPassShorts,
    skinMat: matSkin,
    hatMat: matPassHat,
    armPose: "rail",
    scale: 0.96,
  });
  passenger.position.set(0.56, 0.18, 0.28);
  passenger.rotation.y = 0.28;
  root.add(passenger);

  mergeStaticMeshes(driver);
  mergeStaticMeshes(passenger);
  for (const engine of outboards) mergeStaticMeshes(engine);
  mergeStaticMeshes(root);

  // Tag every mesh for shadows and ScenePass water depth/reflection.
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.userData.castsWaterDepth = true;
    o.castShadow = true;
    o.receiveShadow = true;
  });

  const model = new THREE.Group();
  model.name = "Ship";
  model.add(root);
  model.updateMatrixWorld(true);

  const rig: PredatorRig = { props, wheel, throttles, outboards, crew: [driver, passenger], flexible, flames };

  return {
    model,
    dims,
    rig,
    dispose() {
      const materials = new Set<THREE.Material>();
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m);
      });
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
