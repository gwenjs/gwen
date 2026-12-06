import type { Vec3 } from "@gwenjs/math";

/** No stored velocity: the composable maps this to the zero vector. */
function unreadVelocity(): Vec3 | undefined {
  return undefined;
}

export function noStoredVelocity(): Vec3 {
  return unreadVelocity() as Vec3; // boundary: an inactive body has no stored velocity; the composable maps that to zero
}
