import { describe, expectTypeOf, it } from "vitest";
import type {
  EngineErrorBus,
  EngineFrame,
  EngineMemory,
  GwenEngineBase,
  GwenEngineServices,
  GwenErrorBusBase,
  GwenErrorPayload,
  GwenError,
  GwenServiceKey,
  GwenWasmError,
  MemoryView,
  MemoryViewArray,
  MemoryViewDescriptor,
  MemoryViewType,
  WasmMemoryRegion,
} from "@gwenjs/schema";

declare const engine: GwenEngineBase;
declare const memory: EngineMemory;
declare const f32Desc: MemoryViewDescriptor<"f32">;
declare const rawDesc: MemoryViewDescriptor<"dataview">;

describe("engine contracts in schema", () => {
  it("a plugin names the engine contracts from schema", () => {
    expectTypeOf<EngineErrorBus>().toExtend<GwenErrorBusBase>();
    expectTypeOf<EngineErrorBus["emit"]>().toEqualTypeOf<(event: GwenErrorPayload) => void>();
    expectTypeOf<EngineErrorBus["on"]>().toEqualTypeOf<
      (handler: (event: GwenErrorPayload) => void) => () => void
    >();
    expectTypeOf<EngineErrorBus["onFatal"]>().toEqualTypeOf<(cb: () => void) => () => void>();
    expectTypeOf<EngineErrorBus["install"]>().toEqualTypeOf<(() => () => void) | undefined>();

    expectTypeOf<MemoryViewType>().toEqualTypeOf<
      "u8" | "u16" | "u32" | "i8" | "i16" | "i32" | "f32" | "f64" | "dataview"
    >();
    expectTypeOf<MemoryViewDescriptor<"u8">>().toEqualTypeOf<{
      name: string;
      type: "u8";
      ptr: () => number;
      length: () => number;
      rereadsArray?: boolean;
    }>();
    expectTypeOf<{
      name: string;
      type: "u8";
      ptr: () => number;
      length: () => number;
    }>().toExtend<MemoryViewDescriptor<"u8">>();
    expectTypeOf<MemoryViewArray<"u16">>().toEqualTypeOf<Uint16Array>();
    expectTypeOf<MemoryView<"f64">["name"]>().toEqualTypeOf<string>();
    expectTypeOf<MemoryView<"f64">["array"]>().toEqualTypeOf<Float64Array>();
    expectTypeOf<MemoryView<"f64">["epoch"]>().toEqualTypeOf<number>();
    expectTypeOf<MemoryView<"f64">["dispose"]>().toEqualTypeOf<() => void>();
    expectTypeOf<WasmMemoryRegion>().toEqualTypeOf<{
      name: string;
      byteOffset: number;
      byteLength: number;
      type: "u8" | "u16" | "u32" | "i8" | "i16" | "i32" | "f32" | "f64";
    }>();

    expectTypeOf<GwenWasmError<"PHYSICS2D:X">>().toExtend<GwenError>();
    expectTypeOf<GwenWasmError<"PHYSICS2D:X">["code"]>().toEqualTypeOf<"PHYSICS2D:X">();
    expectTypeOf<GwenWasmError<"PHYSICS2D:X">["exportName"]>().toEqualTypeOf<string>();
    expectTypeOf<GwenWasmError<"PHYSICS2D:X">["cause"]>().toEqualTypeOf<unknown>();
    expectTypeOf<GwenWasmError["code"]>().toEqualTypeOf<`CORE:${string}`>();
  });

  it("schema types the errors and memory keys", () => {
    expectTypeOf<GwenEngineServices["errors"]>().toEqualTypeOf<EngineErrorBus>();
    expectTypeOf<GwenEngineServices["memory"]>().toEqualTypeOf<EngineMemory>();
    expectTypeOf(engine.inject("errors")).toEqualTypeOf<EngineErrorBus>();
    expectTypeOf(engine.inject("memory")).toEqualTypeOf<EngineMemory>();
    expectTypeOf<"wasm:bridge">().not.toExtend<GwenServiceKey>();
  });

  it("memory view keeps the array type", () => {
    expectTypeOf(memory.view(f32Desc).array).toEqualTypeOf<Float32Array>();
    expectTypeOf(memory.view(rawDesc).array).toEqualTypeOf<DataView>();
  });

  it("memory epoch is readonly", () => {
    expectTypeOf<Pick<EngineMemory, "epoch">>().toEqualTypeOf<{ readonly epoch: number }>();
  });

  it("frame keeps its four readonly members", () => {
    expectTypeOf<EngineFrame>().toEqualTypeOf<{
      readonly alpha: number;
      readonly fixedStep: boolean;
      readonly steps: number;
      readonly rendering: boolean;
    }>();
  });
});
