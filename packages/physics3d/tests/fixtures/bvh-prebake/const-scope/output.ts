/* oxlint-disable no-var, no-unused-vars */
import { useMeshCollider } from "@gwenjs/physics3d";
const nearest = "./gone.glb";
export function near() {
  const nearest = "./a.glb";
  return useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
}
const outer = "./a.glb";
export function enclosing() {
  return useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
}
const other = "./gone.glb",
  own = "./a.glb";
export const neighbour = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
