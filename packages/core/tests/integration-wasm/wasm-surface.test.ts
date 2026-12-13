import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GwenError } from "@gwenjs/schema";
import { describe, expect, expectTypeOf, it } from "vitest";

import { defineWasmSurface, useWasmSurface } from "../../src/bridge/index.js";
import { CoreErrorCodes, createEngine, GwenContextError } from "../../src/index.js";
import type { GwenProvides } from "../../src/engine/engine-types.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
import { WasmBridgeImpl } from "../../src/bridge/wasm-bridge.js";

/**
 * `expectTypeOf` does not run under vitest.wasm.config.ts (that project does not typecheck).
 * The pins below are proved by `pnpm typecheck` (`tsconfig.test.json` includes this file).
 * `exports` is the live glue object, so a name the surface does not declare is still
 * present at runtime. The `not.toHaveProperty` and `keyof` pins are type-level only.
 */

interface CountSurface {
  count_entities: () => number;
  component_staging_ptr: () => number;
}

interface StatsSurface {
  stats: () => string;
}

interface PhysicsPair {
  physics3d_init: () => void;
  physics3d_step: () => void;
}

interface PhysicsOne {
  physics3d_init: () => void;
}

interface NoExports {}

interface FreeSurface {
  free_shared_buffer: (ptr: number, byteLength: number) => void;
}

interface CountOnly {
  count_entities: () => number;
}

interface Boot {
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

async function boot(): Promise<Boot> {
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

async function close(pair: Boot): Promise<void> {
  if (pair.closed) return;
  pair.closed = true;
  try {
    await pair.engine.stop();
  } finally {
    pair.bridge.dispose();
  }
}

async function entry(): Promise<void> {
  const loaded = await import("@gwenjs/core/bridge");
  expect(loaded.useWasmSurface).toBeTypeOf("function");
}

describe("wasm surface", () => {
  it("declared exports typed across surfaces and engines", async () => {
    await entry();
    const counts = defineWasmSurface<CountSurface>({
      id: "counts",
      exports: ["count_entities", "component_staging_ptr"] as const,
      codePrefix: "SURFACE:",
    });
    const text = defineWasmSurface<StatsSurface>({
      id: "stats",
      exports: ["stats"] as const,
      codePrefix: "SURFACE:",
    });
    const first = await boot();
    const second = await boot();
    try {
      const onFirst = first.engine.run(() => useWasmSurface(counts));
      const again = first.engine.run(() => useWasmSurface(counts));
      const onSecond = second.engine.run(() => useWasmSurface(counts));
      const stats = second.engine.run(() => useWasmSurface(text));
      expect(onFirst.variant).toBe("light");
      expect(onSecond.variant).toBe("light");
      expectTypeOf(onFirst.exports.count_entities).returns.toEqualTypeOf<number>();
      expectTypeOf(onFirst.exports.component_staging_ptr).returns.toEqualTypeOf<number>();
      expectTypeOf(stats.exports.stats).returns.toEqualTypeOf<string>();
      expectTypeOf(onFirst.exports).not.toHaveProperty("create_entity");
      expectTypeOf(onFirst.exports).not.toHaveProperty("stats");
      expectTypeOf(stats.exports).not.toHaveProperty("count_entities");
      expectTypeOf<keyof typeof onFirst.exports>().toEqualTypeOf<
        "count_entities" | "component_staging_ptr"
      >();
      expectTypeOf<keyof typeof stats.exports>().toEqualTypeOf<"stats">();
      expect(onFirst.exports.count_entities()).toBe(0);
      expect(again.exports.count_entities()).toBe(0);
      first.engine.createEntity();
      expect(onFirst.exports.count_entities()).toBe(1);
      expect(again.exports.count_entities()).toBe(1);
      expect(onSecond.exports.count_entities()).toBe(0);
      await close(first);
      expect(onSecond.exports.count_entities()).toBe(0);
      let disposed: unknown;
      try {
        void onFirst.exports;
      } catch (error: unknown) {
        disposed = error;
      }
      expect(disposed).toBeInstanceOf(GwenError);
      if (!(disposed instanceof GwenError)) throw new Error("expected GwenError");
      expect(disposed.code).toBe(CoreErrorCodes.ENGINE_DISPOSED);
    } finally {
      await close(first);
      await close(second);
    }
  });

  it("requireExports names absent exports each call", async () => {
    await entry();
    const pair = await boot();
    try {
      const two = defineWasmSurface<PhysicsPair>({
        id: "physics-pair",
        exports: ["physics3d_init", "physics3d_step"] as const,
        codePrefix: "SURFACE:",
      });
      const one = defineWasmSurface<PhysicsOne>({
        id: "physics-one",
        exports: ["physics3d_init"] as const,
        codePrefix: "SURFACE:",
      });
      const none = defineWasmSurface<NoExports>({
        id: "physics-none",
        exports: [] as const,
        codePrefix: "SURFACE:",
      });
      const both = pair.engine.run(() => useWasmSurface(two));
      const single = pair.engine.run(() => useWasmSurface(one));
      const empty = pair.engine.run(() => useWasmSurface(none));
      expect(both.variant).toBe("light");
      let first: unknown;
      let second: unknown;
      try {
        both.requireExports();
      } catch (error: unknown) {
        first = error;
      }
      try {
        both.requireExports();
      } catch (error: unknown) {
        second = error;
      }
      expect(first).toBeInstanceOf(GwenError);
      expect(second).toBeInstanceOf(GwenError);
      if (!(first instanceof GwenError) || !(second instanceof GwenError)) {
        throw new Error("expected GwenError");
      }
      expect(first.code).toBe("CORE:WASM_EXPORT_MISSING");
      expect(second.code).toBe("CORE:WASM_EXPORT_MISSING");
      expect(first.message).toContain("Missing WASM exports: physics3d_init, physics3d_step.");
      expect(second.message).toContain("Missing WASM exports: physics3d_init, physics3d_step.");
      let only: unknown;
      try {
        single.requireExports();
      } catch (error: unknown) {
        only = error;
      }
      expect(only).toBeInstanceOf(GwenError);
      if (!(only instanceof GwenError)) throw new Error("expected GwenError");
      expect(only.code).toBe("CORE:WASM_EXPORT_MISSING");
      expect(only.message).toContain("Missing WASM exports: physics3d_init.");
      empty.requireExports();
    } finally {
      await close(pair);
    }
  });

  it("mapError wraps a raw free_shared_buffer failure", async () => {
    await entry();
    const pair = await boot();
    try {
      const surface = defineWasmSurface<FreeSurface>({
        id: "free-buffer",
        exports: ["free_shared_buffer"] as const,
        codePrefix: "SURFACE:",
      });
      const handle = pair.engine.run(() => useWasmSurface(surface));
      const name = "free_shared_buffer";
      let caught: unknown;
      try {
        handle.exports.free_shared_buffer(0x1000, 32);
      } catch (error: unknown) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(GwenError);
      const mapped = handle.mapError(caught, name);
      expect(mapped).not.toBe(caught);
      expect(mapped).toBeInstanceOf(GwenError);
      if (!(mapped instanceof GwenError)) throw new Error("expected GwenError");
      expect(mapped.code).toBe(CoreErrorCodes.INVALID_SHARED_BUFFER);
      expect(mapped).toMatchObject({ exportName: name, cause: caught });
    } finally {
      await close(pair);
    }
  });

  it("handle fails outside an engine and survives run", async () => {
    await entry();
    const surface = defineWasmSurface<CountOnly>({
      id: "count-only",
      exports: ["count_entities"] as const,
      codePrefix: "SURFACE:",
    });
    let named: unknown;
    try {
      useWasmSurface(surface, "myComposable");
    } catch (error: unknown) {
      named = error;
    }
    expect(named).toBeInstanceOf(GwenContextError);
    if (!(named instanceof GwenContextError)) throw new Error("expected GwenContextError");
    expect(named.code).toBe(CoreErrorCodes.OUTSIDE_ENGINE_CONTEXT);
    expect(named.composable).toBe("myComposable");
    let omitted: unknown;
    try {
      useWasmSurface(surface);
    } catch (error: unknown) {
      omitted = error;
    }
    expect(omitted).toBeInstanceOf(GwenContextError);
    if (!(omitted instanceof GwenContextError)) throw new Error("expected GwenContextError");
    expect(omitted.code).toBe(CoreErrorCodes.OUTSIDE_ENGINE_CONTEXT);
    expect(omitted.composable).toBe("useWasmSurface");

    const bare = await createEngine({ maxEntities: 4, _bridge: new WasmBridgeImpl() });
    try {
      const read = bare.tryInject.bind(bare);
      bare.tryInject = <K extends keyof GwenProvides>(key: K): GwenProvides[K] | undefined => {
        if (key === "wasm:bridge") return undefined;
        return read(key);
      };
      let missing: unknown;
      try {
        bare.run(() => useWasmSurface(surface));
      } catch (error: unknown) {
        missing = error;
      }
      expect(missing).toBeInstanceOf(GwenContextError);
      if (!(missing instanceof GwenContextError)) throw new Error("expected GwenContextError");
      expect(missing.code).toBe(CoreErrorCodes.OUTSIDE_ENGINE_CONTEXT);
      expect(missing.composable).toBe("useWasmSurface");
    } finally {
      await bare.stop();
    }

    const pair = await boot();
    try {
      const handle = pair.engine.run(() => useWasmSurface(surface));
      expect(handle.exports.count_entities()).toBe(0);
    } finally {
      await close(pair);
    }
  });
});
