import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export default defineActor("input-rmub", prefab, () => 1);

export const Anchor = defineActor("Anchor", prefab, (/*@map*/ anchorMark) => anchorMark);
