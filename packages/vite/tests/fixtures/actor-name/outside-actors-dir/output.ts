import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const Boss = defineActor("Boss", prefab, (/*@map*/ bossMark) => bossMark);
