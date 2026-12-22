/** The signatures of `set.at` and `set.at3d`, the spawn pose of a prefab `init`. */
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
  expectTypeOf<[number, number]>().toExtend<ArgsOfAt<Setter>>();
  expectTypeOf<[number, number, number, number]>().not.toExtend<ArgsOfAt<Setter>>();
});

/** The type of `at3d`, or a message when the setter has none. */
type At3d<Setter> = Setter extends { at3d: infer A } ? A : "the setter has no at3d";
type ArgsOfAt3d<Setter> = At3d<Setter> extends (...args: infer P) => void ? P : never;
type Rotation = Readonly<{ x: number; y: number; z: number; w: number }>;

it("at3d type", () => {
  type Setter = PrefabSetter<typeof Pos>;
  expectTypeOf<At3d<Setter>>().toEqualTypeOf<
    (x: number, y: number, z: number, rotation?: Rotation) => void
  >();
  expectTypeOf<[number, number, number]>().toExtend<ArgsOfAt3d<Setter>>();
  expectTypeOf<[number, number, number, Rotation, number]>().not.toExtend<ArgsOfAt3d<Setter>>();
});
