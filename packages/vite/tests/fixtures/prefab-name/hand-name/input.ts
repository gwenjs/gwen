import { definePrefab } from "@gwenjs/core/actor";

export const Shot = definePrefab([], { name: "Hand" });

export const Quoted = definePrefab([], { "name": "Other", init() {} });

export const Anchor = definePrefab([]);

export const kept = (/*@map*/ keptMark) => keptMark;
