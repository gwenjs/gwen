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
declare const Health: HealthDef;
declare const accessor: EntityAccessor<readonly [PosDef]>;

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
      // @ts-expect-error Health is not in the query
      item.get(Health);
    }
  });

  it("a bare EntityAccessor reads a listed component as Readonly<InferComponent<D>>", () => {
    expectTypeOf(accessor.get(Pos)).toEqualTypeOf<Readonly<InferComponent<typeof Pos>>>();
    expectTypeOf(accessor.get(Pos)).not.toEqualTypeOf<
      Readonly<InferComponent<typeof Pos>> | undefined
    >();
  });

  it("a bare EntityAccessor rejects an unlisted component", () => {
    // @ts-expect-error Health is not in the accessor
    accessor.get(Health);
  });
});
