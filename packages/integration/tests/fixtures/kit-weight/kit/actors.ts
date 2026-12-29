/** The actors of a small platform level. They live in the folder of the kit, not in the game. */

import { defineActor, definePrefab, useTransform } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";

export const Hero = defineActor(definePrefab([]), () => {
  const body = useDynamicBody({ fixedRotation: true });
  useBoxCollider({ w: 40, h: 40 });
  onUpdate(() => body.setVelocity(120, body.velocity.y));
});

export const Block = defineActor(definePrefab([]), () => {
  useTransform();
  useBoxCollider({ w: 400, h: 40, offsetY: 80 });
});

export const Coin = defineActor(definePrefab([]), () => {
  useTransform();
  useBoxCollider({ w: 20, h: 20, sensor: true, offsetX: 120 });
});
