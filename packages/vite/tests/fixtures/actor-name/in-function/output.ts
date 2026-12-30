import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export function make() {
  const Inner = defineActor(prefab, () => 0) satisfies object;
  return Inner;
}

if (prefab) {
  const Blocked = defineActor(prefab, () => 0) satisfies object;
  make.call(Blocked);
}

export const Anchor = defineActor("Anchor", prefab, (/*@map*/ spot) => spot) satisfies object;
