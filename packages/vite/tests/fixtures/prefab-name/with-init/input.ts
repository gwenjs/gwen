import { definePrefab } from "@gwenjs/core/actor";

export const Shot = definePrefab([Pos], { init(_p, _set) {} });

export const Empty = definePrefab([], {});

export const Tagged = definePrefab([], { tags: ["a"], init() {} });

export const kept = (/*@map*/ keptMark) => keptMark;
