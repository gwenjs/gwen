import { useMeshCollider } from "@gwenjs/physics3d";
export const first = useMeshCollider("./a.glb", { mesh: "Terrain", friction: 2 });
export const last = useMeshCollider("./a.glb", { restitution: 0.5, mesh: "Terrain" });
export const only = useMeshCollider("./a.glb", { layer: 1, mask: 2 });
export const value = 1 + /*@map*/ kept;
