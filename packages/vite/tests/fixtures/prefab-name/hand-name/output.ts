import { definePrefab } from "@gwenjs/core/actor";

export const Shot = definePrefab([], { name: "Hand" });

// prettier-ignore
export const Quoted = definePrefab([], { "name": "Other", init() {} });

export const Anchor = definePrefab([], { name: "Anchor" });

export const kept = (/*@map*/ keptMark) => keptMark;
