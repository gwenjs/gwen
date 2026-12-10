import { defineLayers, useMeshCollider } from "@gwenjs/physics3d";
export const between = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-bdfbd56a.bin", friction: 2, isSensor: true });

export const withLayers = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-bdfbd56a.bin",
  layer: 1,
  mask: 2,
});
const key = "friction";
export const computed = useMeshCollider("./a.glb", { [key]: 1, friction: 2 });
