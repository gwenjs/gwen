import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const A = defineActor("A", prefab, () => 0);

// prettier-ignore
export const Named = defineActor("Kept", prefab, () => {
  useActor(A);
}, { deps: [A] });

export const Anchor = defineActor("Anchor", prefab, (/*@map*/ anchorMark) => anchorMark);
