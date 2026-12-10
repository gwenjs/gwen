import { useMeshCollider } from "@gwenjs/physics3d";
export const nearest = "./gone.glb";
export function near() {
  const nearest = "./a.glb";
  return [nearest, useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" })];
}
export const outer = "./a.glb";
export function enclosing() {
  return useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
}
export const other = "./gone.glb",
  own = "./a.glb";
export const neighbour = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
