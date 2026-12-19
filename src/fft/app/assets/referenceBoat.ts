import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import { makeGltfLoader } from "./shipLoader";
import { dressReferenceBoat } from "./shipMaterials";
import type { BoatVisualAnimator } from "../ship/ship";
import { REFERENCE_BOAT_ANCHORS } from "../ship/config";
import { buildSeatedCrew } from "./predatorBoat";

export type ReferenceLod = 0 | 1 | 2;

type Joint = { pivot: THREE.Vector3; base: THREE.Matrix4 };
function jointMesh(joint: THREE.Object3D): THREE.Mesh {
  let found: THREE.Mesh | undefined;
  joint.traverse(o => { if (!found && o instanceof THREE.Mesh) found = o; });
  if (!found) throw new Error("Boat joint has no geometry: " + joint.name);
  return found;
}

/** Batch the two matching engines and propellers into one draw each. */
export function buildReferenceRig(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const matrix = new THREE.Matrix4();
  const joints: THREE.Object3D[] = [];
  const collect = (name: string): Joint => {
    const joint = root.getObjectByName(name);
    if (!joint) throw new Error("Missing boat joint: " + name);
    const mesh = jointMesh(joint);
    const pivot = new THREE.Vector3().setFromMatrixPosition(matrix.multiplyMatrices(inverse, joint.matrixWorld));
    const base = new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
    joints.push(joint);
    return { pivot, base };
  };
  const engines = [collect("Engine_L"), collect("Engine_R")];
  const props = [collect("Prop_L"), collect("Prop_R")];
  const wheel = root.getObjectByName("Wheel");
  if (!wheel) throw new Error("Missing boat wheel");
  const wheelBase = wheel.quaternion.clone();
  const batch = (a: THREE.Object3D, b: THREE.Object3D, name: string) => {
    const first = jointMesh(a), second = jointMesh(b);
    if (first.geometry !== second.geometry || first.material !== second.material) {
      throw new Error("Boat instances do not share geometry: " + name);
    }
    const mesh = new THREE.InstancedMesh(first.geometry, first.material, 2);
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    return mesh;
  };
  const engineBatch = batch(joints[0]!, joints[1]!, "Outboards");
  const propBatch = batch(joints[2]!, joints[3]!, "Propellers");
  for (const joint of joints) joint.removeFromParent();
  const qEngine = new THREE.Quaternion(), qProp = new THREE.Quaternion(), qWheel = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const axis = new THREE.Vector3(0, 0, 1), offset = new THREE.Vector3();
  const engineDelta = new THREE.Matrix4(), propDelta = new THREE.Matrix4(), result = new THREE.Matrix4();
  const deltas = [new THREE.Matrix4(), new THREE.Matrix4()];
  let spin = 0, time = 0;
  const around = (out: THREE.Matrix4, pivot: THREE.Vector3, q: THREE.Quaternion) => {
    out.makeRotationFromQuaternion(q);
    offset.copy(pivot).applyQuaternion(q).negate().add(pivot);
    return out.setPosition(offset);
  };
  const update = (dt: number, rudder: number, throttle: number, speed: number) => {
    time += dt;
    spin = (spin + dt * (1.5 + Math.abs(speed) * 2.2 + Math.abs(throttle) * 14)) % (Math.PI * 2);
    qEngine.setFromEuler(euler.set(Math.sin(time * 37) * 0.008 * (0.3 + Math.abs(throttle)), -rudder * 0.24, 0, "YXZ"));
    qProp.setFromAxisAngle(axis, spin);
    qWheel.setFromAxisAngle(axis, rudder * 0.9);
    wheel.quaternion.copy(wheelBase).multiply(qWheel);
    for (let i = 0; i < 2; i++) {
      const engine = engines[i]!, prop = props[i]!;
      around(deltas[i]!, engine.pivot, qEngine);
      engineBatch.setMatrixAt(i, result.multiplyMatrices(deltas[i]!, engine.base));
      around(propDelta, prop.pivot, qProp);
      engineDelta.multiplyMatrices(deltas[i]!, propDelta);
      propBatch.setMatrixAt(i, result.multiplyMatrices(engineDelta, prop.base));
    }
    engineBatch.instanceMatrix.needsUpdate = propBatch.instanceMatrix.needsUpdate = true;
  };
  update(0, 0, 0, 0);
  engineBatch.computeBoundingSphere(); propBatch.computeBoundingSphere();
  if (engineBatch.boundingSphere) engineBatch.boundingSphere.radius += 0.8;
  if (propBatch.boundingSphere) propBatch.boundingSphere.radius += 0.8;
  root.traverse(o => {
    if (o === wheel || o === engineBatch || o === propBatch) return;
    o.updateMatrix(); o.matrixAutoUpdate = false;
  });
  return { update, wheel, engineBatch, propBatch };
}

/** Shadow copies use the distant geometry and never write into the color pass. */
export function prepareReferenceShadow(root: THREE.Object3D, material: THREE.Material) {
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const original = Array.isArray(o.material) ? o.material[0] : o.material;
    if (original?.name.includes("BoatGlass")) { o.visible = false; return; }
    o.geometry = o.geometry.clone();
    const geometry = o.geometry;
    geometry.setDrawRange(0, 0);
    o.material = material;
    o.castShadow = true;
    o.receiveShadow = false;
    o.onBeforeShadow = () => geometry.setDrawRange(0, Infinity);
    o.onAfterShadow = () => geometry.setDrawRange(0, 0);
    o.onBeforeRender = () => geometry.setDrawRange(0, 0);
  });
}

export interface ReferenceBoat {
  model: THREE.Group;
  animator: BoatVisualAnimator;
  dispose(): void;
}

export async function loadReferenceBoat(renderer: THREE.WebGLRenderer | WebGPURenderer, lod: ReferenceLod, high: boolean): Promise<ReferenceBoat> {
  const { createBasisLoader } = await import("./basisLoader");
  const basis = createBasisLoader(renderer);
  const loader = makeGltfLoader().setKTX2Loader(basis);
  const resources = new Set<{ dispose(): void }>();
  const track = (root: THREE.Object3D) => root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    resources.add(o.geometry);
    for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
      resources.add(mat);
      for (const value of Object.values(mat)) if (value instanceof THREE.Texture) resources.add(value);
    }
  });
  try {
    const visual = (await loader.loadAsync("/assets/reference-boat-lod" + lod + ".glb")).scene;
    track(visual);
    const shadow = lod === 2 ? visual.clone(true) : (await loader.loadAsync("/assets/reference-boat-lod2.glb")).scene;
    track(shadow);
    const dress = dressReferenceBoat(visual, "isWebGPURenderer" in renderer, high);
    const visualRig = buildReferenceRig(visual), shadowRig = buildReferenceRig(shadow);
    const shadowMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    resources.add(shadowMaterial);
    prepareReferenceShadow(shadow, shadowMaterial);
    visual.traverse(o => {
      if (o instanceof THREE.Mesh) { o.castShadow = false; o.receiveShadow = true; o.userData.castsWaterDepth = true; }
    });
    track(visual); track(shadow);
    const model = new THREE.Group();
    model.name = "Reference boat";
    const crew = buildSeatedCrew(REFERENCE_BOAT_ANCHORS.seats);
    resources.add(crew.geometry);
    for (const material of Array.isArray(crew.material) ? crew.material : [crew.material]) resources.add(material);
    model.add(visual, shadow, crew);
    const flameGeometry = new THREE.ConeGeometry(0.085, 0.7, 8);
    flameGeometry.rotateX(Math.PI / 2);
    const flameMaterial = new THREE.MeshBasicMaterial({
      color: 0xff933e, transparent: true, opacity: 0.68,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    resources.add(flameGeometry); resources.add(flameMaterial);
    const flames = new THREE.InstancedMesh(flameGeometry, flameMaterial, 2);
    flames.name = "Outboard boost flames";
    flames.visible = false;
    flames.frustumCulled = false;
    model.add(flames);
    const flameMatrix = new THREE.Matrix4();
    let flameTime = 0;
    const animator: BoatVisualAnimator = {
      update(dt, rudder, throttle, speed, waterHeight) {
        dress.setWaterLevel(waterHeight);
        visual.updateWorldMatrix(true, false);
        dress.setLights(visual.matrixWorld);
        visualRig.update(dt, rudder, throttle, speed);
        shadowRig.update(dt, rudder, throttle, speed);
        flames.visible = throttle > 1.1;
        if (flames.visible) {
          flameTime += dt;
          for (let i = 0; i < 2; i++) {
            const anchor = REFERENCE_BOAT_ANCHORS.wash[i]!;
            const length = 0.8 + Math.sin(flameTime * 51 + i) * 0.15;
            flameMatrix.makeScale(1, 1, length);
            flameMatrix.setPosition(anchor[0], anchor[1], anchor[2] + 0.3 * length);
            flames.setMatrixAt(i, flameMatrix);
          }
          flames.instanceMatrix.needsUpdate = true;
        }
      },
    };
    return { model, animator, dispose() { for (const resource of resources) resource.dispose(); } };
  } catch (error) {
    for (const resource of resources) resource.dispose();
    throw error;
  } finally {
    basis.dispose();
  }
}
