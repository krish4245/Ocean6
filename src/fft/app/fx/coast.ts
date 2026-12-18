import * as THREE from "three";

interface Island { x: number; z: number; width: number; depth: number; height: number; phase: number }
const ISLANDS: readonly Island[] = [
  { x: -650, z: -1650, width: 510, depth: 210, height: 96, phase: 1.3 },
  { x: 140, z: -2180, width: 370, depth: 180, height: 65, phase: 4.1 },
  { x: 1450, z: -1790, width: 420, depth: 230, height: 108, phase: 2.4 },
  { x: -2030, z: -850, width: 460, depth: 260, height: 120, phase: 0.5 },
];

function elevation(island: Island, x: number, z: number): number {
  const u = (x - island.x) / island.width, v = (z - island.z) / island.depth;
  const edge = Math.max(0, 1 - u * u - v * v);
  const ridges = 0.64 + 0.18 * Math.sin(u * 12 + island.phase) +
    0.10 * Math.sin(u * 27 - v * 8) + 0.08 * Math.cos(v * 15 + u * 9);
  return island.height * Math.pow(edge, 1.35) * ridges - 3;
}

/** Distant, fogged shore silhouettes and a small animated vessel. */
export class DistantCoast extends THREE.Group {
  private readonly smoke: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor() {
    super();
    this.name = "DistantCoast";
    const landMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    const buildingMat = new THREE.MeshStandardMaterial({ color: 0x819096, roughness: 0.95 });
    const buildings = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), buildingMat, ISLANDS.length * 24);
    const matrix = new THREE.Matrix4(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3(), pos = new THREE.Vector3();
    let seed = 12037, count = 0;
    const random = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (const island of ISLANDS) {
      const geometry = new THREE.PlaneGeometry(island.width * 2, island.depth * 2, 48, 20);
      geometry.rotateX(-Math.PI / 2);
      const vertices = geometry.getAttribute("position");
      const colors = new Float32Array(vertices.count * 3);
      const sand = new THREE.Color(0x817d67), hill = new THREE.Color(0x394d42), color = new THREE.Color();
      for (let i = 0; i < vertices.count; i++) {
        const x = vertices.getX(i) + island.x, z = vertices.getZ(i) + island.z;
        const y = elevation(island, x, z);
        vertices.setY(i, y);
        color.copy(sand).lerp(hill, THREE.MathUtils.smoothstep(y, 1, 13));
        colors.set([color.r, color.g, color.b], i * 3);
      }
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geometry.computeVertexNormals();
      const land = new THREE.Mesh(geometry, landMat);
      land.position.set(island.x, 0, island.z);
      this.add(land);
      for (let i = 0; i < 24; i++) {
        const x = island.x + (random() - 0.5) * island.width * 0.95;
        const z = island.z + (random() - 0.5) * island.depth * 0.4;
        const y = elevation(island, x, z);
        const height = 7 + random() ** 2 * 35;
        pos.set(x, y + height * 0.5 - 2, z);
        scale.set(5 + random() * 9, height, 5 + random() * 8);
        matrix.compose(pos, rotation, scale);
        buildings.setMatrixAt(count++, matrix);
      }
    }
    buildings.count = count;
    buildings.instanceMatrix.needsUpdate = true;
    this.add(buildings);
    const boat = new THREE.Group();
    boat.position.set(95, 0, -570);
    const dark = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.9 });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(5, 1.7, 15), dark);
    hull.position.y = 0.2;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.6, 5), dark);
    cabin.position.set(0, 2, 1);
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 2, 8), dark);
    stack.position.set(0, 3.7, 2.6);
    boat.add(hull, cabin, stack);
    this.add(boat);
    const n = 96, positions = new Float32Array(n * 3), phases = new Float32Array(n);
    for (let i = 0; i < n; i++) phases[i] = i / n;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 500 } },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          float t = fract(aPhase + uTime * 0.035);
          vec3 p = vec3(-t * t * 13.0 + sin(aPhase * 61.0) * t * 3.0,
                        4.7 + t * 30.0, 2.6 + cos(aPhase * 42.0) * t * 3.0);
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = clamp((1.0 + t * 9.0) * uScale / max(1.0, -view.z), 1.0, 32.0);
          vAlpha = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.55, 1.0, t));
        }`,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          float r = length(gl_PointCoord * 2.0 - 1.0);
          gl_FragColor = vec4(0.09, 0.095, 0.10, (1.0 - smoothstep(0.15, 1.0, r)) * vAlpha * 0.24);
        }`,
    });
    this.smoke = new THREE.Points(geometry, material);
    this.smoke.position.copy(boat.position);
    this.smoke.frustumCulled = false;
    this.add(this.smoke);
  }

  update(time: number, pixelHeight: number): void {
    this.smoke.material.uniforms.uTime!.value = time;
    this.smoke.material.uniforms.uScale!.value = pixelHeight * 0.5;
  }
}
