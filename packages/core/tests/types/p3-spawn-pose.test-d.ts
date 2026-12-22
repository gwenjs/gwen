/** The signature of `set.at`, the spawn pose of a prefab `init`. */
import { expectTypeOf, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { PrefabSetter } from "../../src/actor/index";

const Pos = defineComponent({ name: "TypeSpawnPosePos", schema: { x: Types.f32 } });

/** The type of `at`, or a message when the setter has none. */
type At<Setter> = Setter extends { at: infer A } ? A : "the setter has no at";
type ArgsOfAt<Setter> = At<Setter> extends (...args: infer P) => void ? P : never;

it("set.at takes x, y and an optional rotation, no fourth number", () => {
  type Setter = PrefabSetter<typeof Pos>;
  expectTypeOf<At<Setter>>().toEqualTypeOf<(x: number, y: number, rotation?: number) => void>();
  expectTypeOf<ArgsOfAt<Setter>>().toEqualTypeOf<[x: number, y: number, rotation?: number]>();
  expectTypeOf<[number, number]>().toExtend<ArgsOfAt<Setter>>();
  expectTypeOf<[number, number, number, number]>().not.toExtend<ArgsOfAt<Setter>>();
});
