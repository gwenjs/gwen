import { definePrefab } from "@gwenjs/core/actor";

const options = { init() {} };

export const Shot = definePrefab([], options);

export const Anchor = definePrefab([]);

export const kept = (/*@map*/ keptMark) => keptMark;
