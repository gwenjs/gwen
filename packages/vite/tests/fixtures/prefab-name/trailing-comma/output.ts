import { definePrefab } from "@gwenjs/core/actor";

export const Shot = definePrefab(
  [Pos], { name: "Shot" },
);

export const kept = (/*@map*/ keptMark) => keptMark;
