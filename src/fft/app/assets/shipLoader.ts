/**
 * Loads the CC0 bowrider (`public/assets/speedboat.glb`, see
 * `public/assets/LICENSES.md`) and preserves its original PBR materials.
 *
 * The result is normalised: scaled so the hull is `targetLength` m long,
 * centred on x and z, and lifted so the keel sits `targetDraft` m below
 * y = 0 (the waterline). The hull's bounds after normalisation are returned
 * as `dims` so the buoyancy columns (`HullPhysics`) match the visual.
 *
 * Meshopt is wired through a module import; this shipped GLB is plain.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { HullDimensions } from "../ship/hullPhysics";

export type ShipModelKind = "gltf" | "procedural";

export interface LoadedShip {
  /** The dressed model, waterline at y = 0, bow toward −z, centred on the hull. */
  model: THREE.Group;
  /** Hull bounds after normalisation (length z, beam x, draft below y = 0). */
  dims: HullDimensions;
  /** Everything to dispose when the model is discarded. */
  dispose(): void;
}

export interface ShipLoadOptions {
  targetLength?: number;
  targetDraft?: number;
  /** Override the fetch (tests). */
  loader?: GLTFLoader;
}

export const SHIP_GLTF_URL = "/assets/speedboat.glb";

export function makeGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

/** Load the detailed bowrider and align its PBR model with the hull solver. */
export async function loadShipGltf(url: string, opts: ShipLoadOptions = {}): Promise<LoadedShip> {
  const targetLength = opts.targetLength ?? 6.96;
  const targetDraft = opts.targetDraft ?? 0.58;
  const loader = opts.loader ?? makeGltfLoader();
  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  root.name = "Speedboat glTF";
  // Source bow faces +X; the boat solver and wake use −Z as forward.
  root.rotation.y = Math.PI / 2;

  const geometries: THREE.BufferGeometry[] = [];
  const hulls: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    geometries.push(o.geometry);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const mat = mats[0];
    if (o.name.toLowerCase().includes("hull") || mat?.name?.toLowerCase().includes("hull")) hulls.push(o);
    for (const m of mats) {
      if (m instanceof THREE.MeshStandardMaterial) {
        m.envMapIntensity = 1.35;
        for (const tex of [m.map, m.normalMap, m.roughnessMap]) {
          if (tex) {
            clampTextureSize(tex, 512);
            tex.anisotropy = 1;
          }
        }
        if (m.name?.toLowerCase().includes("glass")) {
          m.transparent = true;
          m.opacity = 0.48;
          m.roughness = 0.06;
          m.metalness = 0.2;
        }
      }
    }
    o.userData.castsWaterDepth = true;
    o.castShadow = true;
    o.receiveShadow = true;
  });
  const hull = hulls[0];
  if (!hull) throw new Error(`ship glTF ${url}: no hull mesh found`);

  // Normalise on the hull's bounds: length along z, waterline at y = 0.
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(hull);
  const size = box.getSize(new THREE.Vector3());
  if (!(size.z > 0)) throw new Error(`ship glTF ${url}: degenerate hull bounds`);
  const scale = targetLength / size.z;
  const model = new THREE.Group();
  model.name = "Ship";
  root.scale.setScalar(scale);
  root.position.set(-((box.min.x + box.max.x) / 2) * scale, -box.min.y * scale - targetDraft, -((box.min.z + box.max.z) / 2) * scale);
  model.add(root);
  model.updateMatrixWorld(true);
  const dims: HullDimensions = { length: targetLength, beam: size.x * scale, draft: targetDraft };
  return {
    model,
    dims,
    dispose() {
      for (const g of geometries) g.dispose();
      const materials = new Set<THREE.Material>();
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m);
      });
      for (const m of materials) m.dispose();
    },
  };
}

/** `?ship=procedural` (or `gltf`) in the URL; default gltf. */
export function requestedShipModel(search = typeof location !== "undefined" ? location.search : ""): ShipModelKind {
  return new URLSearchParams(search).get("ship") === "procedural" ? "procedural" : "gltf";
}

/**
 * Downsample oversized glTF textures once at load (e.g. 2K/4K -> 512px) so
 * boat materials occupy a few MB in VRAM and keep 144 FPS texture cache hot.
 */
function clampTextureSize(tex: THREE.Texture, maxDim: number): void {
  const img = tex.image as { width?: number; height?: number } | undefined;
  if (!img || !img.width || !img.height) return;
  if (img.width <= maxDim && img.height <= maxDim) return;
  const scale = maxDim / Math.max(img.width, img.height);
  const w = Math.max(2, Math.round(img.width * scale));
  const h = Math.max(2, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
  tex.image = canvas;
  tex.needsUpdate = true;
}
