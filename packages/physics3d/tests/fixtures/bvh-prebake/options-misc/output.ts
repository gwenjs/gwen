import { defineLayers, useMeshCollider } from "@gwenjs/physics3d";
export const layers = defineLayers;
export const between = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-bdfbd56a.bin", friction: 2, sensor: true });
const Layers = defineLayers({ ground: 1, player: 2 });
export const withLayers = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-bdfbd56a.bin",
  layer: Layers.ground,
  mask: Layers.player,
});
export const computed = useMeshCollider("./a.glb", { ["friction"]: 1, friction: 2 });
