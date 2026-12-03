import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { useService } from "@gwenjs/core/system";
import { useDynamicBody } from "@gwenjs/physics2d";

/**
 * A falling body that declares no transform: the physics body alone owns its transform node.
 * With no shape, `useDynamicBody` makes a one-metre box: 50 world units at the default scale.
 */
export const Crate = defineActor(definePrefab([]), () => {
  const canvas = useService("canvas2d");
  useDynamicBody();
  canvas.draw(useEntityId(), { w: 50, h: 50, color: "#8d6e63" });
});
