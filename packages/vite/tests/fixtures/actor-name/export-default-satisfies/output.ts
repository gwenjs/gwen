import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export default defineActor("input-ctfi", prefab, (/*@map*/ spot) => spot) satisfies object;
