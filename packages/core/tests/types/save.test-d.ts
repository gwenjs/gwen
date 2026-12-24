// No `test()` call: verify-red cannot judge one. Vitest typechecks this file all the same.
import { expectTypeOf } from "vitest";

import { defineStore, useSave } from "../../src/store-entry.js";

interface Hero {
  name: string;
  bag: { id: number }[];
}

declare const hero: Hero;

const save = useSave({
  slot: "main",
  version: 1,
  stores: [
    defineStore("hero", (): Hero => hero),
    defineStore("party", () => ({ hero }), { scope: "scene" }),
    defineStore("bag", () => ["a"]),
  ],
});

expectTypeOf(save.write).returns.toEqualTypeOf<Promise<void>>();
expectTypeOf(save.exists).returns.toEqualTypeOf<Promise<boolean>>();
expectTypeOf(save.clear).returns.toEqualTypeOf<Promise<void>>();
