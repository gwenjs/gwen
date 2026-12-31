// A kit a unit refuses: `useActor` of a local, on line 10, column 10 from 0.
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

const Card = definePrefab([]);
export const Bullet = defineActor(Card, () => ({}));

export const Turret = defineActor(Card, () => {
  const spare = Bullet;
  return {
    ammo: useActor(spare),
  };
});
