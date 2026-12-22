import { definePrefab } from "@gwenjs/core/actor";

export const Level1 = definePrefab([]);

export function build() {
  const Inner = definePrefab([]);
  return Inner;
}

export const First = definePrefab([]),
  Second = definePrefab([]);

export const kept = (/*@map*/ keptMark) => keptMark;
