import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });

function dec(value: unknown) {
  return value;
}

@dec
export class Box {}

export const Score = defineActor("Score", prefab, (/*@map*/ scoreMark) => scoreMark);
