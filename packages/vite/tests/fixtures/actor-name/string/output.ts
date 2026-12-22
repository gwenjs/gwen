import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const text = "const A = defineActor(() => {})";

export const Anchor = defineActor("Anchor", prefab, (/*@map*/ anchorMark) => anchorMark);
