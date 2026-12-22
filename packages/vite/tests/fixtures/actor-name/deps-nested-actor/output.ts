import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const C = defineActor("C", prefab, () => 0);

export const Outer = defineActor("Outer", prefab, () => {
  return defineActor(prefab, () => {
    useActor(C);
  });
});

export const kept = (/*@map*/ outerMark) => outerMark;
