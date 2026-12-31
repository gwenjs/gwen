import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

// prettier-ignore
export const Boss = defineActor("Boss", prefab, () => {
  useActor(Other);
  useActor(Helper);
}, { deps: [Other, Helper] });

import { Other } from "./other";

export function Helper() {
  return 0;
}

export const kept = (/*@map*/ helperMark) => helperMark;
