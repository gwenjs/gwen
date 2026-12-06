import { useMeshCollider } from "@gwenjs/physics3d";
export const first = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-3e140228.bin", friction: 2 });
export const last = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-3e140228.bin", restitution: 0.5 });
export const only = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin", layer: 1, mask: 2 });
export const value = 1 + /*@map*/ kept;
