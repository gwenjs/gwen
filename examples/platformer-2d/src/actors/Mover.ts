import { defineActor, definePrefab, useEntityId, useTransform } from "@gwenjs/core/actor";
import { onUpdate, useService } from "@gwenjs/core/system";

/** World units per second. A world unit is a pixel at zoom 1: 150 pixels per second. */
const SPEED = 150;

export const Mover = defineActor(definePrefab([]), () => {
  const transform = useTransform();
  const canvas = useService("canvas2d");
  transform.setPosition(-250, 150);
  canvas.draw(useEntityId(), { w: 50, h: 50, color: "#1e88e5" });
  onUpdate((dt) => {
    transform.translate(SPEED * dt, 0);
  });
});
