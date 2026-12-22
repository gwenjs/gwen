import { definePrefab } from "@gwenjs/core/actor";

const rest = [{ init() {} }];

export const Shot = definePrefab([], ...rest);

export const Anchor = definePrefab([], { name: "Anchor" });

export const kept = (/*@map*/ keptMark) => keptMark;
