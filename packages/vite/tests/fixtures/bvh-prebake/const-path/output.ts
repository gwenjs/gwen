import { preloadMeshCollider, useMeshCollider } from "@gwenjs/physics3d";
export const path = "./anchor.glb";
export const collider = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin", friction: 1 });
export const preload = preloadMeshCollider(import.meta.env.BASE_URL + "bvh-d2cbac40.bin");
export const value = 1 + /*@map*/ kept;
