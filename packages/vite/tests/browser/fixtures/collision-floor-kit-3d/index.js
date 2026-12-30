/** A 3D kit as npm installs one: built JavaScript, its table and the actor of its floor. */
import { defineActor } from "@gwenjs/core/actor";
import { defineCollisions, useBoxCollider, useStaticBody } from "@gwenjs/physics3d";

export const Kit = defineCollisions({ ground: [] });

export const Floor = defineActor(() => {
  useStaticBody();
  useBoxCollider({ w: 20, h: 1, d: 20, group: Kit.ground });
  return {};
});
