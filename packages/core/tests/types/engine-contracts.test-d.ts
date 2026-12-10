import { describe, expectTypeOf, it } from "vitest";
import type {
  EngineErrorBus as SchemaEngineErrorBus,
  EngineFrame as SchemaEngineFrame,
  EngineMemory as SchemaEngineMemory,
  GwenWasmError as SchemaGwenWasmError,
} from "@gwenjs/schema";

import { EngineMemory, GwenWasmError } from "../../src/index";
import type { EngineErrorBus, EngineFrame, GwenEngine } from "../../src/index";
import { useService } from "../../src/system/runtime/define-system";

describe("engine contracts shared with schema", () => {
  it("core error bus and frame are the schema types", () => {
    expectTypeOf<EngineErrorBus>().toEqualTypeOf<SchemaEngineErrorBus>();
    expectTypeOf<EngineFrame>().toEqualTypeOf<SchemaEngineFrame>();
  });

  it("core memory matches the schema interface", () => {
    expectTypeOf<EngineMemory>().toExtend<SchemaEngineMemory>();
    expectTypeOf(useService("memory")).toEqualTypeOf<SchemaEngineMemory>();
    expectTypeOf<GwenEngine["memory"]>().toEqualTypeOf<EngineMemory>();
  });

  it("core WASM error matches the schema type", () => {
    expectTypeOf<GwenWasmError<"PHYSICS2D:X">>().toExtend<SchemaGwenWasmError<"PHYSICS2D:X">>();
    expectTypeOf<GwenWasmError<"PHYSICS2D:X">["code"]>().toEqualTypeOf<"PHYSICS2D:X">();
    expectTypeOf<GwenWasmError>().toExtend<SchemaGwenWasmError>();
    expectTypeOf<GwenWasmError["code"]>().toEqualTypeOf<`CORE:${string}`>();
    expectTypeOf<SchemaGwenWasmError["code"]>().toEqualTypeOf<`CORE:${string}`>();
  });
});
