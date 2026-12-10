import { describe, expectTypeOf, it } from "vitest";
import type { Hookable } from "hookable";
import type {
  EngineLocal as SchemaEngineLocal,
  GwenPluginEngine,
  GwenRuntimeHooks,
  PluginHookBus,
} from "@gwenjs/schema";

import type { EngineLocal, GwenEngine } from "../../src/index";
import type { GwenEngineImpl } from "../../src/engine/gwen-engine";

describe("core against the schema plugin contracts", () => {
  it("core EngineLocal is the schema type with get, peek and use", () => {
    expectTypeOf<EngineLocal<{ n: number }>>().toEqualTypeOf<SchemaEngineLocal<{ n: number }>>();
    expectTypeOf<SchemaEngineLocal<number>["get"]>().parameter(0).toEqualTypeOf<GwenPluginEngine>();
    expectTypeOf<SchemaEngineLocal<number>["peek"]>()
      .parameter(0)
      .toEqualTypeOf<GwenPluginEngine>();
    expectTypeOf<SchemaEngineLocal<number>["peek"]>().returns.toEqualTypeOf<number | undefined>();
    expectTypeOf<EngineLocal<number>["use"]>().toEqualTypeOf<() => number>();
  });

  it("core engine impl and hookable match the schema contracts", () => {
    expectTypeOf<GwenEngineImpl>().toExtend<GwenPluginEngine>();
    expectTypeOf<GwenEngine>().toExtend<GwenPluginEngine>();
    expectTypeOf<Hookable<GwenRuntimeHooks>>().toExtend<PluginHookBus>();
    expectTypeOf<GwenEngine["hooks"]>().toExtend<PluginHookBus>();
  });
});
