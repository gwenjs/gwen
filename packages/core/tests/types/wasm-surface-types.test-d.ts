import { describe, expectTypeOf, it } from "vitest";
import type {
  WasmEngineBase as SchemaWasmEngineBase,
  WasmEntityId as SchemaWasmEntityId,
  WasmSurfaceHandle as SchemaWasmSurfaceHandle,
  WasmSurfaceSpec as SchemaWasmSurfaceSpec,
} from "@gwenjs/schema";

import type { WasmSurfaceHandle, WasmSurfaceSpec } from "../../src/bridge/index";
import type { WasmEngineBase } from "../../src/bridge/wasm-bridge-types";
import type { WasmEntityId } from "../../src/bridge/wasm-bridge";

interface PluginExports {
  plugin_step(dt: number): void;
}

declare const base: WasmEngineBase;

describe("core wasm surface types", () => {
  it("core wasm surface types are the schema types", () => {
    expectTypeOf<SchemaWasmEntityId>().toEqualTypeOf<{
      readonly index: number;
      readonly generation: number;
      free?(): void;
    }>();
    expectTypeOf<WasmEntityId>().toEqualTypeOf<SchemaWasmEntityId>();
    expectTypeOf<WasmEngineBase>().toEqualTypeOf<SchemaWasmEngineBase>();
    expectTypeOf<WasmSurfaceSpec>().toEqualTypeOf<SchemaWasmSurfaceSpec>();
    expectTypeOf<WasmSurfaceHandle>().toEqualTypeOf<SchemaWasmSurfaceHandle>();
    expectTypeOf<WasmSurfaceSpec<PluginExports>>().toEqualTypeOf<
      SchemaWasmSurfaceSpec<PluginExports>
    >();
    expectTypeOf<WasmSurfaceHandle<PluginExports>>().toEqualTypeOf<
      SchemaWasmSurfaceHandle<PluginExports>
    >();
  });

  it("core handle exports are the plugin exports only", () => {
    expectTypeOf<WasmSurfaceHandle<PluginExports>["exports"]>().toEqualTypeOf<PluginExports>();
    expectTypeOf<WasmSurfaceHandle<PluginExports>["exports"]>().not.toHaveProperty("create_entity");
  });

  it("core WasmEngineBase create_entity returns the handle the glue declares", () => {
    expectTypeOf(base.create_entity).returns.toEqualTypeOf<{
      readonly index: number;
      readonly generation: number;
      free(): void;
    }>();
  });

  it("create_entity is assignable to WasmEntityId", () => {
    expectTypeOf(base.create_entity()).toMatchTypeOf<WasmEntityId>();
  });
});
