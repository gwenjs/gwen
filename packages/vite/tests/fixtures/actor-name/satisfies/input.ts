import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([]);
const inner = definePrefab([]) satisfies object;

export const Hero = defineActor(prefab, (/*@map*/ spot) => spot) satisfies object;

export const Empty = defineActor() satisfies object;
export const Arrow = defineActor(() => 0) satisfies object;
export const Fn = defineActor(function () {}) satisfies object;
export const Cast = defineActor((() => 0) as object) satisfies object;
export const Inline = defineActor(definePrefab([]), () => 0) satisfies object;
export const Held = defineActor(inner as object, () => 0) satisfies object;
