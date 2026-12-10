/* oxlint-disable no-unused-vars */
import { defineLayers, useMeshCollider } from "@gwenjs/physics3d";
export const between = useMeshCollider("./a.glb", { friction: 2, mesh: "T", isSensor: true });
const Layers = defineLayers({ ground: 1, player: 2 });
export const withLayers = useMeshCollider("./a.glb", {
  mesh: "T",
  layer: Layers.ground,
  mask: Layers.player,
});
export const computed = useMeshCollider("./a.glb", { ["friction"]: 1, friction: 2 });
