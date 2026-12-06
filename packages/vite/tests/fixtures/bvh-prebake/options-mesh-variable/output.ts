import { useMeshCollider } from "@gwenjs/physics3d";
const name = "Terrain";
export const named = useMeshCollider("./a.glb", { mesh: name, friction: 2 });
export const twice = useMeshCollider("./a.glb", { friction: 2, mesh: "A", mesh: "B" });
export const anchor = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
export const value = 1 + /*@map*/ kept;
