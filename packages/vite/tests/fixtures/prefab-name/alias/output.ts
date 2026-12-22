import { definePrefab as dp } from "@gwenjs/core/actor";

export const Shot = dp([], { name: "Shot" });

export const Anchor = dp([], { name: "Anchor", init() {} });

export const kept = (/*@map*/ keptMark) => keptMark;
