import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([]);

let Hero = defineActor(prefab, (/*@map*/ spot) => spot) satisfies object;
export const first = Hero;
Hero = defineActor("other", prefab, () => 0) satisfies object;
