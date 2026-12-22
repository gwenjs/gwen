import { definePrefab } from "@gwenjs/core/actor";

// prettier-ignore
export const Shot = definePrefab(
  [Pos], { name: "Shot" },
);

export const kept = (/*@map*/ keptMark) => keptMark;
