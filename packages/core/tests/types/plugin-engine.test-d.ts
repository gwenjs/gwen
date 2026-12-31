import { describe, expectTypeOf, it } from "vitest";
import type { Hookable } from "hookable";
import type {
  EngineLocal as SchemaEngineLocal,
  GwenPluginEngine,
  GwenRuntimeHooks,
  PluginHookBus,
  WasmChannelOptions as SchemaWasmChannelOptions,
  WasmModuleHandle as SchemaWasmModuleHandle,
  WasmModuleOptions as SchemaWasmModuleOptions,
  WasmRegionView as SchemaWasmRegionView,
  WasmRingBuffer as SchemaWasmRingBuffer,
} from "@gwenjs/schema";

import type {
  EngineLocal,
  GwenEngine,
  WasmChannelOptions,
  WasmModuleHandle,
  WasmModuleOptions,
  WasmRegionView,
  WasmRingBuffer,
} from "../../src/index";
import type { GwenEngineImpl } from "../../src/engine/gwen-engine";
import type * as handleClasses from "../../src/engine/wasm-module-handle";

// Core's public WASM names are schema's types, and its classes implement the two views.
expectTypeOf<WasmModuleOptions>().toEqualTypeOf<SchemaWasmModuleOptions>();
expectTypeOf<WasmModuleHandle>().toEqualTypeOf<SchemaWasmModuleHandle>();
expectTypeOf<WasmChannelOptions>().toEqualTypeOf<SchemaWasmChannelOptions>();
expectTypeOf<WasmRegionView>().toEqualTypeOf<SchemaWasmRegionView>();
expectTypeOf<WasmRingBuffer>().toEqualTypeOf<SchemaWasmRingBuffer>();
expectTypeOf<handleClasses.WasmRegionView>().toExtend<SchemaWasmRegionView>();
expectTypeOf<handleClasses.WasmRingBuffer>().toExtend<SchemaWasmRingBuffer>();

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
