import { definePrefab } from "@gwenjs/core/actor";

export const Empty = definePrefab();

export const Anchor = definePrefab([]);

export const kept = (/*@map*/ keptMark) => keptMark;
