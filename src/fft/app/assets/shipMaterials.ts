import * as THREE from "three";
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from "three/webgpu";
import { color, materialColor, materialRoughness, mix, positionWorld, smoothstep, uniform } from "three/tsl";
import { REFERENCE_BOAT_ANCHORS } from "../ship/config";

/** Rebuild the authored PBR materials and shade the wet area at the waterline. */
export function dressReferenceBoat(root: THREE.Object3D, nodes: boolean, high: boolean) {
  const water = uniform(0);
  const legacyWater = { value: 0 };
  const port = uniform(new THREE.Vector3()), starboard = uniform(new THREE.Vector3());
  const legacyPort = { value: port.value }, legacyStarboard = { value: starboard.value };
  const replacements = new Map<THREE.Material, THREE.Material>();
  const replace = (original: THREE.Material): THREE.Material => {
    const cached = replacements.get(original);
    if (cached) return cached;
    const src = original as THREE.MeshStandardMaterial;
    const paint = original.name.includes("BoatPaint");
    const glass = original.name.includes("BoatGlass");
    const metal = original.name.includes("BoatMetal");
    const mat = nodes
      ? high && paint ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial()
      : high && paint ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
    mat.name = original.name;
    mat.color.copy(src.color);
    mat.map = src.map;
    mat.roughness = glass ? 0.08 : metal ? 0.25 : 0.34;
    mat.metalness = glass ? 0.08 : metal ? 0.82 : 0.08;
    mat.transparent = glass;
    mat.opacity = glass ? 0.28 : 1;
    mat.depthWrite = !glass;
    mat.side = glass ? THREE.DoubleSide : src.side;
    if ("clearcoat" in mat) {
      mat.clearcoat = 0.4;
      if ("clearcoatRoughness" in mat) mat.clearcoatRoughness = 0.24;
    }
    if (paint && nodes) {
      const nodeMat = mat as MeshStandardNodeMaterial;
      const dry = smoothstep(-0.08, 0.18, positionWorld.y.sub(water));
      nodeMat.colorNode = materialColor.mul(mix(0.65, 1, dry));
      nodeMat.roughnessNode = mix(0.13, materialRoughness, dry);
      const glow = (point: typeof port) => smoothstep(0.025, 0.16, positionWorld.distance(point)).oneMinus();
      nodeMat.emissiveNode = color("#ff3224").mul(glow(port)).add(color("#2fff69").mul(glow(starboard)));
    } else if (paint) {
      mat.onBeforeCompile = shader => {
        shader.uniforms.uReferenceWater = legacyWater;
        shader.uniforms.uPortLight = legacyPort;
        shader.uniforms.uStarboardLight = legacyStarboard;
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vReferencePosition;")
          .replace("#include <begin_vertex>", `#include <begin_vertex>
            vec4 referencePosition = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
              referencePosition = instanceMatrix * referencePosition;
            #endif
            vReferencePosition = (modelMatrix * referencePosition).xyz;`);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vReferencePosition;\nuniform float uReferenceWater;\nuniform vec3 uPortLight;\nuniform vec3 uStarboardLight;")
          .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= mix(0.65, 1.0, smoothstep(-0.08, 0.18, vReferencePosition.y - uReferenceWater));")
          .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(0.13, roughnessFactor, smoothstep(-0.08, 0.18, vReferencePosition.y - uReferenceWater));")
          .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.03, 0.02) * (1.0 - smoothstep(0.025, 0.16, distance(vReferencePosition, uPortLight))) + vec3(0.03, 1.0, 0.14) * (1.0 - smoothstep(0.025, 0.16, distance(vReferencePosition, uStarboardLight)));");
      };
      mat.customProgramCacheKey = () => "reference-boat-wet-v1";
    }
    replacements.set(original, mat);
    return mat;
  };
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.material = Array.isArray(object.material) ? object.material.map(replace) : replace(object.material);
  });
  for (const original of replacements.keys()) original.dispose();
  return {
    setWaterLevel(height: number) { water.value = height; legacyWater.value = height; },
    setLights(matrix: THREE.Matrix4) {
      port.value.fromArray(REFERENCE_BOAT_ANCHORS.runningLights[0]).applyMatrix4(matrix);
      starboard.value.fromArray(REFERENCE_BOAT_ANCHORS.runningLights[1]).applyMatrix4(matrix);
    },
  };
}
