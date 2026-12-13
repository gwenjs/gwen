import { afterEach, describe, expect, it, vi } from "vitest";

import { GwenError, type GwenErrorPayload } from "@gwenjs/schema";

import { CoreErrorCodes } from "../../src/errors.generated.js";
import { GwenWasmError, GwenWasmPanicError } from "../../src/core/error-classes/wasm.js";
import type { WasmModuleOptions } from "../../src/engine/engine-types.js";
import { createEngine } from "../../src/engine/engine-factory.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
import { WasmBridgeImpl } from "../../src/bridge/wasm-bridge.js";

const MAX_ENTITIES = 4;
const COPY_BYTES = MAX_ENTITIES * 32;
const REGION_OFFSET = 64;

const WASM_WITH_MEMORY = Uint8Array.from(
  Buffer.from(
    "0061736d010000000105016000017f030201000503010001072402066d656d6f72790200176777656e5f706c7567696e5f6170695f76657273696f6e00000a0901070041e890fa000b",
    "hex",
  ),
);

function regionModule(name: string, step?: (dt: number) => void): WasmModuleOptions {
  const options: WasmModuleOptions = {
    name,
    url: "http://x/mod.wasm",
    memory: {
      regions: [
        { name: "transforms", byteOffset: REGION_OFFSET, byteLength: COPY_BYTES, type: "f32" as const },
      ],
    },
    transformRegion: "transforms",
  };
  if (step === undefined) return options;
  return { ...options, step: (_handle, dt) => step(dt) };
}

/** Drops `transformRegion` from `regionModule`. The memory region stays. */
function moduleWithoutTransformRegion(name: string, step: (dt: number) => void): WasmModuleOptions {
  const declared = regionModule(name, step);
  const memory = declared.memory;
  if (memory === undefined) {
    throw new Error("regionModule declares memory");
  }
  return {
    name: declared.name,
    url: declared.url,
    memory,
    step: (_handle, dt) => step(dt),
  };
}

describe("transform region before the bridge is active", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throws GwenError CORE:WASM_NOT_INITIALIZED for a region module", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(new Response(WASM_WITH_MEMORY, { status: 200 })),
    );
    const bridge = new WasmBridgeImpl();
    const engine = await createEngine({ maxEntities: MAX_ENTITIES, _bridge: bridge });
    let caught: unknown;
    try {
      try {
        await engine.loadWasmModule(regionModule("early"));
      } catch (error: unknown) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GwenError);
      if (!(caught instanceof GwenError)) {
        throw new Error("expected GwenError");
      }
      expect(caught.code).toBe("CORE:WASM_NOT_INITIALIZED");
      expect(caught.message).toContain("bridge");
    } finally {
      await engine.stop();
    }
  });
});

describe("transform region copy counts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function boot(): Promise<{
    engine: GwenEngine;
    fill: ReturnType<typeof vi.spyOn>;
    copies: number[];
  }> {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(new Response(WASM_WITH_MEMORY, { status: 200 })),
    );
    const bridge = new WasmBridgeImpl();
    const coreMemory = new WebAssembly.Memory({ initial: 1 });
    vi.spyOn(bridge, "isActive").mockImplementation(() => true);
    vi.spyOn(bridge, "allocSharedBuffer").mockImplementation(() => REGION_OFFSET);
    vi.spyOn(bridge, "freeSharedBuffer").mockImplementation(() => undefined);
    vi.spyOn(bridge, "getLinearMemory").mockImplementation(() => coreMemory);
    const fill = vi.spyOn(bridge, "syncTransformsToBuffer").mockImplementation(() => undefined);
    const copies: number[] = [];
    const originalSet = Uint8Array.prototype.set;
    vi.spyOn(Uint8Array.prototype, "set").mockImplementation(function recordSet(
      this: Uint8Array,
      source: ArrayLike<number>,
      offset?: number,
    ) {
      if (source instanceof Uint8Array && source.length === COPY_BYTES && this.length === COPY_BYTES) {
        copies.push(this.byteOffset);
      }
      originalSet.call(this, source, offset);
    });
    const engine = await createEngine({ maxEntities: MAX_ENTITIES, _bridge: bridge });
    return { engine, fill, copies };
  }

  it("does not fill when no module declares a region", async () => {
    const { engine, fill, copies } = await boot();
    let stepped = false;
    try {
      await engine.advance(0.016);
      await engine.loadWasmModule(
        moduleWithoutTransformRegion("plain", () => {
          stepped = true;
        }),
      );
      await engine.advance(0.016);
      await engine.advance(0.016);
      expect(fill).toHaveBeenCalledTimes(0);
      expect(copies).toEqual([]);
      expect(stepped).toBe(true);
    } finally {
      await engine.stop();
    }
  });

  it("fills once per frame and copies once per region module", async () => {
    const { engine, fill, copies } = await boot();
    try {
      await engine.loadWasmModule(regionModule("a"));
      await engine.loadWasmModule(regionModule("b"));
      await engine.advance(0.016);
      await engine.advance(0.016);
      expect(fill).toHaveBeenCalledTimes(2);
      expect(copies).toEqual([REGION_OFFSET, REGION_OFFSET, REGION_OFFSET, REGION_OFFSET]);
    } finally {
      await engine.stop();
    }
  });

  it("does not copy an isolated module", async () => {
    const { engine, fill, copies } = await boot();
    try {
      await engine.loadWasmModule(
        regionModule("boom", () => {
          throw new Error("step failed");
        }),
      );
      await engine.advance(0.016);
      const firstFrameCopies = copies.length;
      copies.length = 0;
      const fillsAfterFirst = fill.mock.calls.length;
      await engine.advance(0.016);
      expect(firstFrameCopies).toBe(1);
      expect(copies).toEqual([]);
      expect(fill.mock.calls.length).toBe(fillsAfterFirst);
    } finally {
      await engine.stop();
    }
  });

  it("skips copies after a recoverable fill error and still steps", async () => {
    const { engine, fill, copies } = await boot();
    fill.mockImplementation(() => {
      throw new GwenWasmError(
        CoreErrorCodes.INVALID_SHARED_BUFFER,
        "invalid shared buffer",
        "sync_transforms_to_buffer",
        new Error("cause"),
      );
    });
    const seen: GwenErrorPayload[] = [];
    const unsubscribe = engine.errors.on((event: GwenErrorPayload) => {
      seen.push(event);
    });
    let stepped = false;
    try {
      await engine.loadWasmModule(
        regionModule("a", () => {
          stepped = true;
        }),
      );
      await engine.advance(0.016);
      expect(fill).toHaveBeenCalledTimes(1);
      expect(copies).toEqual([]);
      expect(stepped).toBe(true);
      expect(engine.state).not.toBe("faulted");
      const payload = seen.find((event) => event.code === CoreErrorCodes.INVALID_SHARED_BUFFER);
      expect(payload?.code).toBe(CoreErrorCodes.INVALID_SHARED_BUFFER);
      expect(payload?.source).toBe("gwen_core.wasm");
    } finally {
      unsubscribe();
      await engine.stop();
    }
  });

  it("does not step modules after the fill traps", async () => {
    const { engine, fill } = await boot();
    fill.mockImplementation(() => {
      throw new GwenWasmPanicError(
        "sync_transforms_to_buffer",
        new WebAssembly.RuntimeError("trap"),
      );
    });
    let stepped = false;
    try {
      await engine.loadWasmModule(
        regionModule("a", () => {
          stepped = true;
        }),
      );
      await engine.advance(0.016);
      expect(stepped).toBe(false);
    } finally {
      await engine.stop();
    }
  });
});
