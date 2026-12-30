import { defineActor, defineLayout, definePrefab } from "@gwenjs/core/actor";
import { defineSystem } from "@gwenjs/core/system";

export const prefab = definePrefab([]);

export const Shot = definePrefab([]) satisfies object;
export const Tick = defineSystem(() => {}) satisfies object;
export const Level = defineLayout(() => ({})) satisfies object;

export const Anchor = defineActor(prefab, (/*@map*/ spot) => spot) satisfies object;
