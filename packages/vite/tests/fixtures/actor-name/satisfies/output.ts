import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const prefab = definePrefab([], { name: "prefab" });
const inner = definePrefab([]) satisfies object;

export const Hero = defineActor("Hero", prefab, (/*@map*/ spot) => spot) satisfies object;

export const Empty = defineActor("Empty") satisfies object;
export const Arrow = defineActor("Arrow", () => 0) satisfies object;
export const Fn = defineActor("Fn", function () {}) satisfies object;
export const Cast = defineActor("Cast", (() => 0) as object) satisfies object;
export const Inline = defineActor("Inline", definePrefab([]), () => 0) satisfies object;
export const Held = defineActor("Held", inner as object, () => 0) satisfies object;
