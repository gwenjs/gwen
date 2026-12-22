import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([1], { name: "prefab" });

export const Anchor = defineActor("Anchor", prefab, (/*@map*/ anchorMark) => anchorMark);
