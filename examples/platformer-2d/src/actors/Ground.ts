import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { useTransform } from "@gwenjs/core/actor";
import { useService } from "@gwenjs/core/system";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Ground = defineActor(definePrefab([]), () => {
  useTransform();
  const canvas = useService("canvas2d");
  useBoxCollider({ w: 2000, h: 50, offsetY: -50 });
  canvas.draw(useEntityId(), { w: 2000, h: 50, color: "#455a64" });
});
