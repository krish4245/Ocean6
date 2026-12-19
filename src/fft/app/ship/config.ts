/** Shared design dimensions and simulation limits for the center-console boat. */
export const BOAT_CONFIG = {
  length: 7.8,
  beam: 2.55,
  draft: 0.58,
  rho: 1000,
  damping: 0.7,
  cruise: 22,
  acceleration: 4.6,
  yawRate: 0.72,
  physicsHz: 120,
  maxFrameDelta: 0.05,
  slamThreshold: 3,
  slamStrength: 0.35,
  landingPenalty: 0.22,
} as const;

/** Visual anchors in the reference model's waterline frame. Physics uses BOAT_CONFIG. */
export const REFERENCE_BOAT_ANCHORS = {
  seats: [[-0.48, 0.71, 1.16], [0.48, 0.71, 1.16]],
  outboards: [[-0.64, 0.43, 3.83], [0.64, 0.43, 3.83]],
  wash: [[-0.64, -0.12, 4.35], [0.64, -0.12, 4.35]],
  bowSpray: [0, 0.32, -3.35],
  runningLights: [[-1.17, 0.71, -0.35], [1.17, 0.71, -0.35]],
} as const;
