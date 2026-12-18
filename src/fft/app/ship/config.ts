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
