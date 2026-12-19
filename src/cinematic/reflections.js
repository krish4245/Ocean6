import {
  Break, Fn, If, Loop, float, getScreenPosition, getViewPosition, int, min,
  mrt, normalView, output, perspectiveDepthToViewZ, reflect, rtt, smoothstep,
  uniform, uv, vec4,
} from 'three/tsl';

/**
 * Optional half-resolution screen-space reflections for the water only.
 *
 * The scene pass stores view-space normals in RGB and a water flag in alpha.
 * Only water pixels enter the bounded ray march. The existing sky reflection
 * remains the miss fallback, so off-screen objects fade naturally.
 */
export class WaterReflections {
  constructor(scenePass, surface, camera, quality = 'high') {
    this.pass = scenePass;
    this.previousMrt = scenePass.getMRT();
    const buffers = mrt({ output, waterNormal: vec4(0) })
      .setClearColor('waterNormal', 0x000000, 0);
    scenePass.setMRT(this.previousMrt ? this.previousMrt.merge(buffers) : buffers);
    this.source = scenePass.getTextureNode('output');
    this.normals = scenePass.getTextureNode('waterNormal');
    const depth = scenePass.getTextureNode('depth');
    const projection = uniform(camera.projectionMatrix);
    const inverseProjection = uniform(camera.projectionMatrixInverse);
    const near = uniform(camera.near), far = uniform(camera.far);
    const steps = quality === 'ultra' || quality === 'max' ? 16 : quality === 'high' ? 12 : quality === 'medium' ? 8 : 6;
    const march = Fn(() => {
      const coord = uv();
      const result = vec4(0).toVar();
      const originNormal = this.normals.sample(coord).toVar();
      const originDepth = depth.sample(coord).r.toVar();
      If(originNormal.a.greaterThan(0.45).and(originDepth.lessThan(1)), () => {
        const normal = originNormal.rgb.normalize().toVar();
        const origin = getViewPosition(coord, originDepth, inverseProjection).toVar();
        const ray = reflect(origin.normalize(), normal).normalize().toVar();
        const start = origin.add(normal.mul(0.08)).add(ray.mul(0.15)).toVar();
        Loop({ start: int(1), end: int(steps + 1), type: 'int', condition: '<' }, ({ i }) => {
          // Spend more samples close to the origin where the boat is reflected.
          const f = float(i).div(steps).toVar();
          const distance = f.mul(f.add(1)).mul(12).toVar();
          const point = start.add(ray.mul(distance)).toVar();
          If(point.z.greaterThan(near.negate()), () => Break());
          const hitUv = getScreenPosition(point, projection).toVar();
          const edge = min(min(hitUv.x, float(1).sub(hitUv.x)), min(hitUv.y, float(1).sub(hitUv.y))).toVar();
          If(edge.lessThanEqual(0), () => Break());
          const hitDepth = depth.sample(hitUv).r.toVar();
          const sceneZ = perspectiveDepthToViewZ(hitDepth, near, far).toVar();
          const gap = sceneZ.sub(point.z).toVar();
          If(hitDepth.lessThan(1).and(gap.greaterThan(0)).and(gap.lessThan(distance.mul(0.07).add(0.22))), () => {
            // The reflected ray must hit an object, never the water itself.
            If(this.normals.sample(hitUv).a.lessThan(0.1), () => {
              const fade = smoothstep(0.015, 0.12, edge).mul(float(1).sub(distance.div(24).mul(0.5)));
              result.assign(vec4(this.source.sample(hitUv).rgb, fade));
              Break();
            });
          });
        });
      });
      return result;
    })();
    // A single half-resolution target, with no blur or history passes.
    this.reflection = rtt(march, null, null, { resolutionScale: 0.5, depthBuffer: false });
    this.material = null;
    this.previousMaterialMrt = null;
    this.setWater(surface);
  }

  /** Call after replacing the ocean mesh during a spectrum rebuild. */
  setWater(surface) {
    if (this.material) {
      this.material.mrtNode = this.previousMaterialMrt;
      this.material.needsUpdate = true;
    }
    this.material = surface?.material ?? null;
    if (!this.material) return;
    this.previousMaterialMrt = this.material.mrtNode;
    const mask = mrt({ waterNormal: vec4(normalView, 1) });
    this.material.mrtNode = this.previousMaterialMrt ? this.previousMaterialMrt.merge(mask) : mask;
    this.material.needsUpdate = true;
  }

  /** Add a restrained, hit-only reflection over the existing sky response. */
  composite(color) {
    const hit = this.reflection.a.mul(this.normals.a);
    return color.add(this.reflection.rgb.mul(hit).mul(0.3));
  }

  dispose() {
    this.setWater(null);
    this.pass.setMRT(this.previousMrt);
    this.reflection.dispose();
  }
}
