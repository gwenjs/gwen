import { definePrefab } from "@gwenjs/core/actor";

declare function make(): { init(): void };

export const Shot = definePrefab([], make());

export const Anchor = definePrefab([], { name: "Anchor" });

export const kept = (/*@map*/ keptMark) => keptMark;
