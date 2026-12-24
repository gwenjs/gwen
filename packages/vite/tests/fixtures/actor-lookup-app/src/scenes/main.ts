import { defineActor, definePrefab, useActorLookup } from "@gwenjs/core/actor";
import { defineScene } from "@gwenjs/core/scene";

const Enemy = defineActor(definePrefab([]), () => ({ hit: () => 1 }));

export const Main = defineScene("main", () => {
  console.log(useActorLookup(Enemy));
});
