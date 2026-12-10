import { describe, expectTypeOf, it } from "vitest";
import type {
  ChunkColumns as SchemaChunkColumns,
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
import { defineComponent, Types } from "../../src/schema";

const Position = defineComponent({
  name: "QueryTypesPosType",
  schema: { x: Types.f32, y: Types.f32 },
});

type Defs = readonly [typeof Position];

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
