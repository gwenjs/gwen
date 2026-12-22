import { defineActor, definePrefab } from "./barrel";

export const prefab = definePrefab([], { name: "prefab" });

export const Score = defineActor("Score", prefab, (/*@map*/ scoreMark) => scoreMark);
