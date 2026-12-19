import { describe, expectTypeOf, it } from "vitest";
import type {
  ComponentDefinition,
  EntityAccessor,
  GwenPluginEngine,
  InferComponent,
  Types,
} from "@gwenjs/schema";

type PosDef = ComponentDefinition<{ x: typeof Types.f32; y: typeof Types.f32 }>;
type HealthDef = ComponentDefinition<{ hp: typeof Types.f32 }>;

declare const engine: GwenPluginEngine;
declare const Pos: PosDef;
declare const accessor: EntityAccessor<readonly [PosDef]>;

// expect-type 1.3.0 types `.not.toBeCallableWith` as `never` (index.d.ts), so it
// cannot fail. A call-signature check is the same rejection, and it turns red as
// soon as `get` accepts a definition that the query did not list.
type Accepts<Fn, Def> = Fn extends (def: Def) => unknown ? true : false;

describe("entity accessor reads", () => {
  it("createLiveQuery items read a listed component as Readonly<InferComponent<D>>", () => {
    for (const item of engine.createLiveQuery([Pos])) {
      expectTypeOf(item.get(Pos)).toEqualTypeOf<Readonly<InferComponent<typeof Pos>>>();
      expectTypeOf(item.get(Pos)).not.toEqualTypeOf<
        Readonly<InferComponent<typeof Pos>> | undefined
      >();
    }
  });

  it("createLiveQuery items reject an unlisted component", () => {
    for (const item of engine.createLiveQuery([Pos])) {
      expectTypeOf<Accepts<typeof item.get, PosDef>>().toEqualTypeOf<true>();
      expectTypeOf<Accepts<typeof item.get, HealthDef>>().toEqualTypeOf<false>();
    }
  });

  it("a bare EntityAccessor reads a listed component as Readonly<InferComponent<D>>", () => {
    expectTypeOf(accessor.get(Pos)).toEqualTypeOf<Readonly<InferComponent<typeof Pos>>>();
    expectTypeOf(accessor.get(Pos)).not.toEqualTypeOf<
      Readonly<InferComponent<typeof Pos>> | undefined
    >();
  });

  it("a bare EntityAccessor rejects an unlisted component", () => {
    expectTypeOf<Accepts<typeof accessor.get, PosDef>>().toEqualTypeOf<true>();
    expectTypeOf<Accepts<typeof accessor.get, HealthDef>>().toEqualTypeOf<false>();
  });
});
