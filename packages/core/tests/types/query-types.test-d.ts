import { describe, expectTypeOf, it } from "vitest";
import type {
  ChunkColumns as SchemaChunkColumns,
  ComponentDefinition,
  EntityAccessor as SchemaEntityAccessor,
  LiveQuery as SchemaLiveQuery,
  Query as SchemaQuery,
  QueryChunk as SchemaQueryChunk,
} from "@gwenjs/schema";

import type {
  ChunkColumns,
  EntityAccessor,
  LiveQuery,
  Query,
  QueryChunk,
} from "../../src/system/runtime/define-system";
import type { EntityId } from "../../src/types/entity";
import { defineComponent, Types } from "../../src/schema";

const Position = defineComponent({
  name: "QueryTypesPosType",
  schema: { x: Types.f32, y: Types.f32 },
});

type Defs = readonly [typeof Position];

declare const searched: Query<Defs>;
declare const Unqueried: ComponentDefinition<{ hp: typeof Types.f32 }>;
expectTypeOf(searched.first).returns.toEqualTypeOf<EntityId | undefined>();
expectTypeOf(searched.find).returns.toEqualTypeOf<EntityId | undefined>();
expectTypeOf(searched.some).returns.toEqualTypeOf<boolean>();
searched.some((chunk, row) => {
  expectTypeOf(chunk).toEqualTypeOf<QueryChunk<Defs>>();
  expectTypeOf(row).toEqualTypeOf<number>();
  expectTypeOf(Unqueried).not.toExtend<Parameters<typeof chunk.get>[0]>();
  return false;
});

describe("core query types", () => {
  it("core query types are the schema types", () => {
    expectTypeOf<SchemaQuery<Defs>>().not.toBeAny();
    expectTypeOf<Query<Defs>>().toEqualTypeOf<SchemaQuery<Defs>>();
    expectTypeOf<QueryChunk<Defs>>().toEqualTypeOf<SchemaQueryChunk<Defs>>();
    expectTypeOf<ChunkColumns<typeof Position>>().toEqualTypeOf<
      SchemaChunkColumns<typeof Position>
    >();
    expectTypeOf<LiveQuery<number>>().toEqualTypeOf<SchemaLiveQuery<number>>();
    expectTypeOf<EntityAccessor<Defs>>().toEqualTypeOf<SchemaEntityAccessor<Defs>>();
  });
});
