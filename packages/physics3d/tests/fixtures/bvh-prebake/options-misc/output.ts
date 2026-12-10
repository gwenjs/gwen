import { defineLayers, useMeshCollider } from "@gwenjs/physics3d";
export const layers = defineLayers;
export const between = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-bdfbd56a.bin", friction: 2, isSensor: true });

export const withLayers = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-bdfbd56a.bin",
  layer: 1,
  mask: 2,
});
export const computed = useMeshCollider("./a.glb", { ["friction"]: 1, friction: 2 });
