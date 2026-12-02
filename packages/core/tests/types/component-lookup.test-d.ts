import { expectTypeOf } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import {
  useComponentLookup,
  type ComponentDef,
  type ComponentLookup,
} from "../../src/system/index";

const Position = defineComponent({
  name: "LookupTypePosition",
  schema: { x: Types.f32, y: Types.f32 },
});

const Mixed = defineComponent({
  name: "LookupTypeMixed",
  schema: { big: Types.u64, target: Types.entity, x: Types.f32 },
});

const lookup = useComponentLookup(Position);

expectTypeOf(lookup).toEqualTypeOf<ComponentLookup<typeof Position>>();
expectTypeOf(lookup.locate).toEqualTypeOf<(index: number, generation: number) => number>();
expectTypeOf(lookup.columns.x).toEqualTypeOf<Float32Array>();

const mixed = useComponentLookup(Mixed);

// An entity field is two u32 lanes; a u64 field is not a column.
expectTypeOf(mixed.columns.target).toEqualTypeOf<{
  readonly index: Uint32Array;
  readonly generation: Uint32Array;
}>();
expectTypeOf<keyof typeof mixed.columns>().toEqualTypeOf<"target" | "x">();

// A component definition is the only argument.
expectTypeOf(useComponentLookup).toBeCallableWith(Position);
type Argument = Parameters<typeof useComponentLookup>[0];
expectTypeOf<Argument>().toEqualTypeOf<ComponentDef>();
expectTypeOf<{ name: string }>().not.toExtend<Argument>();
expectTypeOf<string>().not.toExtend<Argument>();
