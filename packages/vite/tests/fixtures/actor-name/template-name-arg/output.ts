import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const Named = defineActor(`n`, prefab, () => 1);

export const Anchor = defineActor("Anchor", prefab, (/*@map*/ anchorMark) => anchorMark);
