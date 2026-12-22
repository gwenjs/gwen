import { defineActor as da, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const Score = da("Score", prefab, (/*@map*/ scoreMark) => scoreMark);
