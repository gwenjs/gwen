import { definePrefab as dp } from "@gwenjs/core/actor";

export const Shot = dp([]);

export const Anchor = dp([], { init() {} });

export const kept = (/*@map*/ keptMark) => keptMark;
