import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([]);

export const Hero = (defineActor(prefab, (/*@map*/ spot) => spot) satisfies object)!;

export const Foe = <object>(defineActor(prefab, () => 0) as object);
