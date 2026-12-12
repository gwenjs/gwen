import { describe, expectTypeOf, it } from "vitest";
import type {
  WasmEngineBase,
  WasmEntityId,
  WasmSurfaceHandle,
  WasmSurfaceSpec,
} from "@gwenjs/schema";

interface PluginExports {
  plugin_step(dt: number): void;
}

declare const base: WasmEngineBase;
declare const handle: WasmSurfaceHandle;
declare const spec: WasmSurfaceSpec;
declare const pluginHandle: WasmSurfaceHandle<PluginExports>;

describe("wasm surface types in schema", () => {
  it("a plugin names the wasm surface types from schema alone", () => {
    expectTypeOf<WasmSurfaceSpec>().toEqualTypeOf<WasmSurfaceSpec<WasmEngineBase>>();
    expectTypeOf<WasmSurfaceHandle>().toEqualTypeOf<WasmSurfaceHandle<WasmEngineBase>>();

    expectTypeOf<WasmEntityId["index"]>().toEqualTypeOf<number>();
    expectTypeOf<WasmEntityId["generation"]>().toEqualTypeOf<number>();

    expectTypeOf(spec.exports).toEqualTypeOf<readonly (keyof WasmEngineBase & string)[]>();
    expectTypeOf(handle.memory).toEqualTypeOf<WebAssembly.Memory | null>();
    expectTypeOf(handle.exports).toEqualTypeOf<WasmEngineBase>();
    expectTypeOf(pluginHandle.exports).toEqualTypeOf<WasmEngineBase & PluginExports>();
    expectTypeOf(pluginHandle.call<number>)
      .parameter(0)
      .toEqualTypeOf<keyof PluginExports & string>();
  });

  it("a plugin handle exposes only its own exports", () => {
    expectTypeOf(pluginHandle.exports).toEqualTypeOf<PluginExports>();
    expectTypeOf<keyof typeof pluginHandle.exports>().toEqualTypeOf<"plugin_step">();
  });

  it("a plugin handle does not expose create_entity", () => {
    expectTypeOf(pluginHandle.exports).not.toHaveProperty("create_entity");
  });

  it("create_entity returns the handle the glue declares", () => {
    expectTypeOf(base.create_entity()).toEqualTypeOf<{
      readonly index: number;
      readonly generation: number;
      free(): void;
    }>();
  });

  it("create_entity is assignable to WasmEntityId", () => {
    expectTypeOf(base.create_entity()).toMatchTypeOf<WasmEntityId>();
  });
});
