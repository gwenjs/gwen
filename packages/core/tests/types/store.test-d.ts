// No `test()` call: verify-red cannot judge one. Vitest typechecks this file all the same.
import { expectTypeOf } from "vitest";

import { defineStore, useStore } from "../../src/store-entry.js";

interface Hero {
  name: string;
  path: { x: number; y: number }[];
  mood: "calm" | "angry";
  target: Hero | null;
}

declare const hero: Hero;

/** Whether `defineStore` takes an `init` that returns `State`. */
type Accepts<State> = typeof defineStore extends (name: string, init: () => State) => unknown
  ? true
  : false;

// defineStore refuses what cannot be saved.
expectTypeOf<Accepts<{ a: Map<string, number> }>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<{ a: Set<number> }>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<{ a: () => number }>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<{ a: symbol }>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<{ a: bigint }>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<{ a: string | undefined }>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<{ a: { left: number; tick(): void } }>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<{ a: { b: { at: Date }[] } }>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<number>>().toEqualTypeOf<false>();
expectTypeOf<Accepts<{ hero: Hero; bag: string[]; on: boolean }>>().toEqualTypeOf<true>();

// useStore returns the type of init.
const Run = defineStore("run", () => ({ score: 0, items: ["a"], hero }));
const Party = defineStore("party", (): Hero => hero, { scope: "scene" });

expectTypeOf(useStore(Run)).toEqualTypeOf<{ score: number; items: string[]; hero: Hero }>();
expectTypeOf(useStore(Party)).toEqualTypeOf<Hero>();
