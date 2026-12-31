import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([]);

export default defineActor(prefab, (/*@map*/ spot) => spot) satisfies object;
