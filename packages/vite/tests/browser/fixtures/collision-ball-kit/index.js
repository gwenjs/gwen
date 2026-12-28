/**
 * A kit of balls, built JavaScript. A game installs it under two names: two kits whose tables have
 * the same text and no link.
 */
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import {
  defineCollisions,
  useBoxCollider,
  useDynamicBody,
  useSphereCollider,
  useStaticBody,
} from "@gwenjs/physics2d";

const Balls = defineCollisions({ ball: ["ball"] });

export const Floor = defineActor(definePrefab([]), () => {
  useStaticBody();
  useBoxCollider({ w: 400, h: 20, group: Balls.ball });
  return {};
});

export const Ball = defineActor(definePrefab([]), () => {
  useDynamicBody();
  useSphereCollider({ radius: 10, group: Balls.ball });
  return {};
});
