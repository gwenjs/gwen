import { definePrefab } from "@gwenjs/core/actor";

export const Shot = definePrefab([Pos], { name: "Shot", init(_p, _set) {} });

export const Empty = definePrefab([], { name: "Empty" });

export const Tagged = definePrefab([], { name: "Tagged", tags: ["a"], init() {} });

export const kept = (/*@map*/ keptMark) => keptMark;
