import { defineActor, definePrefab, useActor, useTrait, useTraitOf } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { Damageable } from "../traits";

const Enemy = defineActor(definePrefab([]), () => {
  useTrait(Damageable, { hit: () => {} });
});

export const Main = defineScene("main", () => {
  const enemy = useActor(Enemy);
  const damageable = useTraitOf(Damageable);
  onEnter(() => void damageable(enemy.spawn())?.hit());
});
