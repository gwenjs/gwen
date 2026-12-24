import { describe, expectTypeOf, it } from "vitest";
import type {
  ChunkColumns,
  ComponentDefinition,
  EntityAccessor,
  EntityId,
  LiveQuery,
  Query,
  QueryChunk,
  Types,
} from "@gwenjs/schema";

type Body = ComponentDefinition<{
  pos: typeof Types.vec2;
  hp: typeof Types.f32;
  tag: typeof Types.string;
}>;
type Defs = readonly [Body];

declare const query: Query<Defs>;
declare const chunk: QueryChunk<Defs>;
declare const accessor: EntityAccessor<Defs>;
declare const Actor: Body;
declare const Other: ComponentDefinition<{ speed: typeof Types.f32 }>;

expectTypeOf(query.first).returns.toEqualTypeOf<EntityId | undefined>();
expectTypeOf(query.find).returns.toEqualTypeOf<EntityId | undefined>();
expectTypeOf(query.some).returns.toEqualTypeOf<boolean>();
query.find((found, row) => {
  expectTypeOf(found).toEqualTypeOf<QueryChunk<Defs>>();
  expectTypeOf(row).toEqualTypeOf<number>();
  expectTypeOf(Other).not.toExtend<Parameters<typeof found.get>[0]>();
  return false;
});

describe("query types in schema", () => {
  it("a plugin names the query types from schema alone", () => {
    expectTypeOf<Query<Defs>>().not.toBeAny();
    expectTypeOf<QueryChunk<Defs>>().not.toBeAny();
    expectTypeOf<LiveQuery<number>>().toEqualTypeOf<Iterable<number>>();

    expectTypeOf(query.count).toEqualTypeOf<number>();
    expectTypeOf(query.each()).toEqualTypeOf<LiveQuery<EntityAccessor<Defs>>>();
    for (const item of query) {
      expectTypeOf(item).toEqualTypeOf<QueryChunk<Defs>>();
    }

    expectTypeOf(chunk.count).toEqualTypeOf<number>();
    expectTypeOf(chunk.entityId(0)).toEqualTypeOf<EntityId>();
    expectTypeOf(chunk.get(Actor)).toEqualTypeOf<ChunkColumns<Body>>();
    expectTypeOf(chunk.get(Actor).hp).toEqualTypeOf<Float32Array>();
    expectTypeOf(chunk.get(Actor).pos).toEqualTypeOf<{
      readonly x: Float32Array;
      readonly y: Float32Array;
    }>();
    expectTypeOf<keyof ChunkColumns<Body>>().toEqualTypeOf<"pos" | "hp">();
    expectTypeOf(chunk.get<Body>).returns.toEqualTypeOf<ChunkColumns<Body>>();
    expectTypeOf(Other).not.toExtend<Body>();

    expectTypeOf(accessor.id).toEqualTypeOf<EntityId>();
    expectTypeOf(accessor.get(Actor).hp).toEqualTypeOf<number>();
    expectTypeOf(accessor.get<Body>).returns.toEqualTypeOf<
      Readonly<{ pos: { x: number; y: number }; hp: number; tag: string }>
    >();
  });
});
