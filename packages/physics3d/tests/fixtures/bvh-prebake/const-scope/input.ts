/* oxlint-disable no-var, no-unused-vars */
import { useMeshCollider } from "@gwenjs/physics3d";
const nearest = "./gone.glb";
export function near() {
  const nearest = "./a.glb";
  return useMeshCollider(nearest);
}
const outer = "./a.glb";
export function enclosing() {
  return useMeshCollider(outer);
}
const other = "./gone.glb",
  own = "./a.glb";
export const neighbour = useMeshCollider(own);
