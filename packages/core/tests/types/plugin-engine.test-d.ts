import type { Hookable } from "hookable";
import { describe, expectTypeOf, it } from "vitest";
import type {
  ChunkColumns as SchemaChunkColumns,
  EngineLocal as SchemaEngineLocal,
  EntityAccessor as SchemaEntityAccessor,
  GwenPluginEngine,
  GwenRuntimeHooks,
  LiveQuery as SchemaLiveQuery,
  PluginHookBus,
  Query as SchemaQuery,
  QueryChunk as SchemaQueryChunk,
} from "@gwenjs/schema";

import type { EngineLocal, GwenEngine } from "../../src/index";
import type {
  ChunkColumns,
  EntityAccessor,
  LiveQuery,
  Query,
  QueryChunk,
} from "../../src/system/runtime/define-system";
import { defineComponent, Types } from "../../src/schema";

const Position = defineComponent({
  name: "PluginEnginePosType",
  schema: { x: Types.f32, y: Types.f32 },
});

type Defs = readonly [typeof Position];

describe("core query and engine-local types", () => {
  it("core query and engine-local types are the schema types", () => {
    expectTypeOf<Query<Defs>>().toEqualTypeOf<SchemaQuery<Defs>>();
    expectTypeOf<QueryChunk<Defs>>().toEqualTypeOf<SchemaQueryChunk<Defs>>();
    expectTypeOf<ChunkColumns<typeof Position>>().toEqualTypeOf<
      SchemaChunkColumns<typeof Position>
    >();
    expectTypeOf<LiveQuery<number>>().toEqualTypeOf<SchemaLiveQuery<number>>();
    expectTypeOf<EntityAccessor<Defs>>().toEqualTypeOf<SchemaEntityAccessor<Defs>>();
    expectTypeOf<EngineLocal<number>>().toEqualTypeOf<SchemaEngineLocal<number>>();
    expectTypeOf<SchemaEngineLocal<number>["get"]>().parameters.toEqualTypeOf<[GwenPluginEngine]>();
    expectTypeOf<SchemaEngineLocal<number>["peek"]>().parameters.toEqualTypeOf<
      [GwenPluginEngine]
    >();
  });
});

describe("core engine and hook bus", () => {
  it("core engine and hook bus match the schema contracts", () => {
    expectTypeOf<GwenPluginEngine>().not.toBeAny();
    expectTypeOf<PluginHookBus>().not.toBeAny();
    expectTypeOf<GwenEngine>().toExtend<GwenPluginEngine>();
    expectTypeOf<Hookable<GwenRuntimeHooks>>().toExtend<PluginHookBus>();
    expectTypeOf<GwenEngine["hooks"]>().toExtend<PluginHookBus>();
    expectTypeOf<GwenEngine["createQuery"]>().toEqualTypeOf<GwenPluginEngine["createQuery"]>();
    expectTypeOf<GwenEngine["createLiveQuery"]>().toEqualTypeOf<
      GwenPluginEngine["createLiveQuery"]
    >();
  });
});
