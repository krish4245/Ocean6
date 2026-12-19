import * as THREE from 'three';
import {
  cameraFar, cameraNear, cameraPosition, clamp, color, exp, float, max, mix, perspectiveDepthToViewZ,
  positionView, positionWorld, screenUV, uniform, vec2, viewportDepthTexture, viewportSharedTexture,
} from 'three/tsl';

/**
 * Refract the opaque scene through a transparent water material. The viewport
 * nodes copy the opaque color and depth before the water is drawn. Objects
 * under the water must be opaque and drawn before the surface.
 */
export function createWaterRefraction(viewNormal, foamMask, quality = 'high') {
  const absorption = uniform(new THREE.Vector3(0.28, 0.09, 0.055));
  const scatterColor = uniform(new THREE.Color('#075b70'));
  const strength = uniform(0.0084);
  const maxPath = uniform(32);
  const depth = viewportDepthTexture();
  const viewZ = coord => perspectiveDepthToViewZ(depth.sample(coord).r, cameraNear, cameraFar);
  let coord = screenUV;

  if (quality !== 'low') {
    const displaced = clamp(screenUV.add(viewNormal.xy.mul(strength)), vec2(0.001), vec2(0.999));
    // Reject a displaced sample in front of the water. This keeps a boat
    // crossing the surface from bleeding into the water behind it.
    const inFront = viewZ(displaced).greaterThan(positionView.z.sub(0.04));
    coord = inFront.select(screenUV, displaced);
  }

  const behind = viewZ(coord);
  const rayScale = positionWorld.distance(cameraPosition).div(max(positionView.z.negate(), 0.01));
  const path = clamp(positionView.z.sub(behind).mul(rayScale), 0, maxPath);
  const transmission = exp(absorption.mul(path).negate());
  const sceneColor = viewportSharedTexture(coord).rgb;
  const tinted = sceneColor.mul(transmission).add(scatterColor.mul(float(1).sub(transmission)));
  const backdrop = mix(tinted, color('#d4e4df'), foamMask);

  return {
    backdrop,
    absorption,
    strength,
    maxPath,
    setLook(params) {
      scatterColor.value.set(params.color.waterColor);
      strength.value = Math.min(0.025, Math.max(0, params.fresnel.refractionStrength * 0.06));
      maxPath.value = Math.max(1, params.color.depth);
      const coefficients = params.color.absorptionCoefficients;
      if (coefficients) absorption.value.set(Math.max(0, coefficients[0]), Math.max(0, coefficients[1]), Math.max(0, coefficients[2]));
    },
  };
}
