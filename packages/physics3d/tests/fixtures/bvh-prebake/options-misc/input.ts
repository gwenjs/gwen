import { defineCollisions, useMeshCollider } from "@gwenjs/physics3d";
export const layers = defineCollisions;
export const between = useMeshCollider("./a.glb", { friction: 2, mesh: "T", sensor: true });
const Layers = defineCollisions({ ground: [], player: [] });
export const withLayers = useMeshCollider("./a.glb", {
  mesh: "T",
  layer: Layers.ground,
  mask: Layers.player,
});
export const computed = useMeshCollider("./a.glb", { ["friction"]: 1, friction: 2 });
