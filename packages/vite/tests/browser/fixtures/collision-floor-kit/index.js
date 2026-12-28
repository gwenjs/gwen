/** A kit as npm installs one: built JavaScript, its table and the actor of its floor. */
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { defineCollisions, useBoxCollider, useStaticBody } from "@gwenjs/physics2d";

export const Kit = defineCollisions({ ground: [] });

export const Floor = defineActor(definePrefab([]), () => {
  useStaticBody();
  useBoxCollider({ w: 400, h: 20, group: Kit.ground });
  return {};
});
