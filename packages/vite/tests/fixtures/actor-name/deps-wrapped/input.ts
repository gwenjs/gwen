import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

export const prefab = definePrefab([]);

export const A = defineActor("A", prefab, () => 0);

export const Boss = defineActor(prefab, () => {
  useActor(A);
}) satisfies object;

export const Odd = defineActor(prefab, (Dep) => {
  useActor(Dep);
  useActor(Later);
}) satisfies object;

export const Later = defineActor("L", prefab, () => 0);

export const kept = (/*@map*/ bossMark) => bossMark;
