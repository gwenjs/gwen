import { definePrefab } from "@gwenjs/core/actor";

export const Level1 = definePrefab([], { name: "Level1" });

export function build() {
  const Inner = definePrefab([], { name: "Inner" });
  return Inner;
}

export const First = definePrefab([], { name: "First" }),
  Second = definePrefab([], { name: "Second" });

export const kept = (/*@map*/ keptMark) => keptMark;
