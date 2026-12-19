import type * as THREE from "three";
import type { Ship } from "./ship";

/** Convert a reference boat point from its waterline frame to world space. */
export function placeVisualAnchor(out: THREE.Vector3, ship: Ship, anchor: readonly number[], dx = 0, dz = 0): THREE.Vector3 {
  return out.set(anchor[0]! + dx, anchor[1]!, anchor[2]! + dz - ship.physics.originShiftZ)
    .applyQuaternion(ship.quaternion).add(ship.position);
}
