import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const A = defineActor("A", prefab, () => 0);

// prettier-ignore
export const Boss = defineActor("Boss", prefab, () => {
  useActor(A);
  useActor(A);
}, { deps: [A] });

export const kept = (/*@map*/ bossMark) => bossMark;
