import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export function make() {
  // prettier-ignore
  const Inner = defineActor("Inner", prefab, () => {
    useActor(Later);
  }, { deps: [Later] });
  return Inner;
}

export const Later = defineActor("L", prefab, () => 0);

export const kept = (/*@map*/ innerMark) => innerMark;
