import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GwenError } from "@gwenjs/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import { defineWasmSurface, useWasmSurface, type WasmSurfaceSpec } from "../../src/bridge/index.js";
import { CoreErrorCodes, createEngine, GwenWasmError } from "../../src/index.js";
import type { GwenEngine } from "../../src/engine/engine-types.js";
import type { WasmEngineBase } from "../../src/engine/wasm-bridge-types.js";
import { WasmBridgeImpl } from "../../src/engine/wasm-bridge.js";
import { createRealEngine } from "../../src/testing/create-real-engine.js";

interface LightExports {
  count_entities: () => number;
  stats: () => string;
}

interface BufferExports {
  free_shared_buffer: (ptr: number, byteLength: number) => void;
}

interface AbsentExports {
  plugin_owned_tick: () => number;
  plugin_owned_tock: () => number;
}

const LIGHT_STATS = '{"entities":0,"transforms":0}';

function lightSurface(id: string): WasmSurfaceSpec<LightExports> {
  return defineWasmSurface<LightExports>({
    id,
    exports: ["count_entities", "stats"],
    codePrefix: "LIGHT:",
  });
}

interface IsolatedBoot {
  engine: GwenEngine;
  bridge: WasmBridgeImpl;
  closed: boolean;
}

function lightSource(): { jsUrl: string; wasmUrl: string } {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../wasm/light");
  const wasmBytes = readFileSync(path.join(root, "gwen_core_bg.wasm"));
  return {
    jsUrl: pathToFileURL(path.join(root, "gwen_core_factory.js")).href,
    wasmUrl: `data:application/wasm;base64,${wasmBytes.toString("base64")}`,
  };
}

async function bootIsolated(): Promise<IsolatedBoot> {
  const source = lightSource();
  const bridge = new WasmBridgeImpl();
  await bridge.init("light", { ...source, wasmInstance: "isolated", maxEntities: 8 });
  const engine = await createEngine({
    variant: "light",
    maxEntities: 8,
    wasmInstance: "isolated",
    _bridge: bridge,
  });
  return { engine, bridge, closed: false };
}

async function closeIsolated(pair: IsolatedBoot): Promise<void> {
  if (pair.closed) return;
  pair.closed = true;
  try {
    await pair.engine.stop();
  } finally {
    pair.bridge.dispose();
  }
}

function caught(run: () => void): unknown {
  try {
    run();
    return undefined;
  } catch (error: unknown) {
    return error;
  }
}

describe("wasm surface contract", () => {
  it("plugin-declared Exports interface gives typed calls and the engine memory", async () => {
    const real = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const handle = real.engine.run(() => useWasmSurface(lightSurface("light-glue")));
      expectTypeOf(handle.exports).toEqualTypeOf<WasmEngineBase & LightExports>();
      expect(handle.exports.count_entities()).toBe(0);
      expect(handle.exports.count_entities()).toBe(real.bridge.engine().count_entities());
      expect(handle.exports.stats()).toBe(LIGHT_STATS);
      expect(handle.exports.stats()).toBe(real.bridge.engine().stats());
      expect(handle.memory).toBe(real.bridge.getLinearMemory());
    } finally {
      await real.dispose();
    }
  });

  it("memory is shared across shared engines and distinct across isolated ones", async () => {
    const sharedA = await createRealEngine({ variant: "light", maxEntities: 4 });
    const sharedB = await createRealEngine({ variant: "light", maxEntities: 4 });
    const isolatedA = await bootIsolated();
    const isolatedB = await bootIsolated();
    try {
      const memoryA = sharedA.engine.run(() => useWasmSurface(lightSurface("shared-a")).memory);
      const memoryB = sharedB.engine.run(() => useWasmSurface(lightSurface("shared-b")).memory);
      expect(memoryA).toBeInstanceOf(WebAssembly.Memory);
      expect(memoryB).toBe(memoryA);
      expect(memoryA).toBe(sharedA.bridge.getLinearMemory());
      const left = isolatedA.engine.run(() => useWasmSurface(lightSurface("iso-a")).memory);
      const right = isolatedB.engine.run(() => useWasmSurface(lightSurface("iso-b")).memory);
      expect(left).toBeInstanceOf(WebAssembly.Memory);
      expect(right).toBeInstanceOf(WebAssembly.Memory);
      expect(left).not.toBe(right);
    } finally {
      await sharedA.dispose();
      await sharedB.dispose();
      await closeIsolated(isolatedA);
      await closeIsolated(isolatedB);
    }
  });

  it("shared buffer alloc, double free and zero size", async () => {
    const real = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const handle = real.engine.run(() =>
        useWasmSurface(
          defineWasmSurface<BufferExports>({
            id: "buffers",
            exports: ["free_shared_buffer"],
            codePrefix: "LIGHT:",
          }),
        ),
      );
      expect(typeof handle.allocSharedBuffer).toBe("function");
      const ptr = handle.allocSharedBuffer(32);
      expect(ptr).not.toBe(0);
      expect(ptr % 8).toBe(0);
      handle.freeSharedBuffer(0, 0);
      handle.freeSharedBuffer(ptr, 32);
      const again = caught(() => {
        handle.freeSharedBuffer(ptr, 32);
      });
      expect(again).toBeInstanceOf(GwenWasmError);
      if (!(again instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
      expect(again.code).toBe(CoreErrorCodes.INVALID_SHARED_BUFFER);
      const wrong = caught(() => {
        handle.freeSharedBuffer(0x1000, 32);
      });
      expect(wrong).toBeInstanceOf(GwenWasmError);
      if (!(wrong instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
      expect(wrong.code).toBe(CoreErrorCodes.INVALID_SHARED_BUFFER);
      const raw = caught(() => {
        handle.exports.free_shared_buffer(0x1000, 32);
      });
      const mapped = handle.mapError(raw, "free_shared_buffer");
      expect(mapped).toBeInstanceOf(GwenWasmError);
      if (!(mapped instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
      expect(mapped.code).toBe(CoreErrorCodes.INVALID_SHARED_BUFFER);
      const zero = caught(() => {
        handle.allocSharedBuffer(0);
      });
      expect(zero).toBeInstanceOf(GwenError);
      if (!(zero instanceof GwenError)) throw new Error("expected GwenError");
      expect(zero.code).toBe(CoreErrorCodes.SHARED_BUFFER_ALLOC_FAILED);
    } finally {
      await real.dispose();
    }
  });

  it("members after dispose", async () => {
    const real = await createRealEngine({ variant: "light", maxEntities: 4 });
    const handle = real.engine.run(() => useWasmSurface(lightSurface("disposed")));
    try {
      await real.dispose();
      expect(handle.memory).toBeNull();
      const alloc = caught(() => {
        handle.allocSharedBuffer(32);
      });
      expect(alloc).toBeInstanceOf(GwenError);
      if (!(alloc instanceof GwenError)) throw new Error("expected GwenError");
      expect(alloc.code).toBe(CoreErrorCodes.ENGINE_DISPOSED);
      const free = caught(() => {
        handle.freeSharedBuffer(0x1000, 32);
      });
      expect(free).toBeInstanceOf(GwenError);
      if (!(free instanceof GwenError)) throw new Error("expected GwenError");
      expect(free.code).toBe(CoreErrorCodes.ENGINE_DISPOSED);
    } finally {
      await real.dispose();
    }
  });

  it("requireExports message carries the surface id and the absent names", async () => {
    const real = await createRealEngine({ variant: "light", maxEntities: 4 });
    try {
      const surface: WasmSurfaceSpec<AbsentExports> = defineWasmSurface<AbsentExports>({
        id: "absent-pair",
        exports: ["plugin_owned_tick", "plugin_owned_tock"],
        codePrefix: "PLUGIN:",
      });
      const handle = real.engine.run(() => useWasmSurface(surface));
      const error = caught(() => {
        handle.requireExports();
      });
      expect(error).toBeInstanceOf(GwenError);
      if (!(error instanceof GwenError)) throw new Error("expected GwenError");
      expect(error.code).toBe("CORE:WASM_EXPORT_MISSING");
      expect(error.message).toContain(
        "Missing WASM exports: plugin_owned_tick, plugin_owned_tock.",
      );
      expect(error.message).toContain("absent-pair");
    } finally {
      await real.dispose();
    }
  });
});
