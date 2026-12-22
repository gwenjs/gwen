import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

export const Score = defineActor("Score", prefab, (/*@map*/ scoreMark: number) => scoreMark);

export const View = <span />;
