import { defineActor, definePrefab, onStart, useEntityId, useTransform } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useHTML } from "@gwenjs/renderer-html";

/** An HTML element that follows an entity the system moves every frame. */
export const Marker = defineActor(definePrefab([]), () => {
  const transform = useTransform();
  const id = useEntityId();
  const html = useHTML("hud", String(id));
  onStart(() => {
    html.mount('<b data-stack-marker="">marker</b>');
    html.follow(id);
  });
  onUpdate((dt) => {
    transform.setPosition(transform.worldRaw.x + 60 * dt, 20);
  });
});
