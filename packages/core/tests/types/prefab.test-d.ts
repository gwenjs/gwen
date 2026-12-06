import type { GwenPrefabExtensions } from "@gwenjs/schema";
import { expectTypeOf, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { definePrefab, type PrefabDefinition } from "../../src/actor/runtime/define-prefab";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { usePrefab } from "../../src/actor/runtime/use-actor";
import { placeActor, placePrefab } from "../../src/actor/runtime/place";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
});

const Health = defineComponent({
  name: "Health",
  schema: { hp: Types.f32 },
});

const prefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: Health, defaults: { hp: 1 } },
]);

definePrefab([
  {
    def: Position,
    defaults: {
      x: 0,
      y: 0,
      // @ts-expect-error unknown field
      z: 1,
    },
  },
]);

const handle = usePrefab(prefab);
handle.spawn({ x: 1, hp: 2 });
handle.spawn({
  x: 1,
  // @ts-expect-error unknown field
  nope: 1,
});

placePrefab(prefab, { props: { x: 2, hp: 3 } });
placePrefab(prefab, {
  props: {
    // @ts-expect-error unknown field
    nope: 1,
  },
});

const actor = defineActor(prefab, (props: { hp: number }) => ({ hp: props.hp }));
placeActor(actor, { props: { hp: 4 } });
placeActor(actor, {
  props: {
    // @ts-expect-error wrong props
    hp: "x",
  },
});

it("definePrefab accepts typed extensions as 2nd argument", () => {
  const defined = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }], {
    extensions: { label: "typed" },
  });
  expectTypeOf(defined.extensions).toEqualTypeOf<Readonly<Partial<GwenPrefabExtensions>>>();
});

type Accepts<T> = typeof definePrefab extends (entries: T) => unknown ? true : false;

it("definePrefab infers a component array that is not a tuple", () => {
  const slots: { def: typeof Position; defaults: { x?: number; y?: number } }[] = [
    { def: Position, defaults: { x: 0, y: 0 } },
  ];
  const listed = definePrefab(slots);
  type Listed = typeof listed extends PrefabDefinition<infer E> ? E : never;
  expectTypeOf<Listed["length"]>().toEqualTypeOf<number>();
  expectTypeOf<Listed[number]>().toEqualTypeOf<typeof Position>();
});

it("definePrefab infers a mixed list, refuses others", () => {
  const base = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
  const mixed = definePrefab([Health, { def: Position, defaults: { x: 1, y: 2 } }, base]);
  type Defs = typeof mixed extends PrefabDefinition<infer E> ? E : never;
  expectTypeOf<Defs[0]>().toEqualTypeOf<typeof Health>();
  expectTypeOf<Defs[1]>().toEqualTypeOf<typeof Position>();
  expectTypeOf<Defs["length"]>().toEqualTypeOf<2>();
  const Pos = defineComponent({
    name: "Pos",
    schema: { x: Types.f32, y: Types.f32 },
  });
  const Vel = defineComponent({
    name: "Vel",
    schema: { x: Types.f32, y: Types.f32 },
  });
  const pair = definePrefab([Pos, Vel]);
  type Pair = typeof pair extends PrefabDefinition<infer E> ? E : never;
  expectTypeOf<Pair["length"]>().toEqualTypeOf<2>();
  expectTypeOf<Pair[0]>().toEqualTypeOf<typeof Pos>();
  expectTypeOf<Pair[1]>().toEqualTypeOf<typeof Vel>();
  expectTypeOf<Accepts<readonly [undefined]>>().toEqualTypeOf<false>();
  expectTypeOf<Accepts<readonly [null]>>().toEqualTypeOf<false>();
  expectTypeOf<Accepts<readonly [42]>>().toEqualTypeOf<false>();
  expectTypeOf<Accepts<readonly ["x"]>>().toEqualTypeOf<false>();
  expectTypeOf<Accepts<readonly [{}]>>().toEqualTypeOf<false>();
  expectTypeOf<
    Accepts<readonly [{ def: { name: number }; defaults: Record<string, never> }]>
  >().toEqualTypeOf<false>();
  expectTypeOf<Accepts<readonly [{ components: readonly [] }]>>().toEqualTypeOf<false>();
});
