import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const Hero = defineActor("Hero", prefab, (/*@map*/ spot) => spot) as object;
