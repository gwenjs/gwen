/**
 * A 3D kit of balls, built JavaScript. A game installs it under two names: two kits whose tables
 * have the same text and no link.
 */
import { defineActor } from "@gwenjs/core/actor";
import {
  defineCollisions,
  useBoxCollider,
  useDynamicBody,
  useSphereCollider,
  useStaticBody,
} from "@gwenjs/physics3d";

const Balls = defineCollisions({ ball: ["ball"] });

export const Floor = defineActor(() => {
  useStaticBody();
  useBoxCollider({ w: 20, h: 1, d: 20, group: Balls.ball });
  return {};
});

export const Ball = defineActor(() => {
  useDynamicBody();
  useSphereCollider({ radius: 0.5, group: Balls.ball });
  return {};
});
