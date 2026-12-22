import { definePrefab } from "@gwenjs/core/actor";

export function inner() {
  const definePrefab = (list: number[]) => list;
  const Hidden = definePrefab([]);
  return Hidden;
}

export const Anchor = definePrefab([], { name: "Anchor" });

export const kept = (/*@map*/ keptMark) => keptMark;
