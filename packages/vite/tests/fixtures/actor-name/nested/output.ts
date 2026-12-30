import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const Hero = (defineActor("Hero", prefab, (/*@map*/ spot) => spot) satisfies object)!;

export const Foe = <object>(defineActor("Foe", prefab, () => 0) as object);
