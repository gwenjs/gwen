import { defineActor, definePrefab, useActor as ua } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const A = defineActor("A", prefab, () => 0);

// prettier-ignore
export const Boss = defineActor("Boss", prefab, () => {
  ua(A);
}, { deps: [A] });

export const kept = (/*@map*/ bossMark) => bossMark;
