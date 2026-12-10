import { useMeshCollider } from "other-lib";
import { useMeshCollider as real } from "@gwenjs/physics3d";
export const foreign = useMeshCollider("./foreign.glb");
export const anchor = real({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
export const value = 1 + /*@map*/ kept;
