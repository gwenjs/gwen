import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([]);

export const Hero = defineActor(prefab, (/*@map*/ spot) => spot) as object;
