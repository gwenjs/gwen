import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { useService } from "@gwenjs/core/system";
import { useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";

/**
 * A falling body that declares no transform: the physics body alone owns its transform node.
 * The box is one metre: 50 world units at the default scale.
 */
export const Crate = defineActor(definePrefab([]), () => {
  const canvas = useService("canvas2d");
  useDynamicBody();
  useBoxCollider({ w: 50, h: 50 });
  canvas.draw(useEntityId(), { w: 50, h: 50, color: "#8d6e63" });
});
