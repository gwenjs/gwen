import { useMeshCollider } from "@gwenjs/physics3d";
export const nearest = "./gone.glb";
export function near() {
  const nearest = "./a.glb";
  return [nearest, useMeshCollider(nearest)];
}
export const outer = "./a.glb";
export function enclosing() {
  return useMeshCollider(outer);
}
export const other = "./gone.glb",
  own = "./a.glb";
export const neighbour = useMeshCollider(own);
