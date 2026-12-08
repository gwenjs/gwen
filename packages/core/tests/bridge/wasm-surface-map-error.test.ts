import { describe, expect, it } from "vitest";

import { defineWasmSurface, useWasmSurface } from "../../src/bridge/index.js";
import { CoreErrorCodes, GwenWasmError, GwenWasmPanicError } from "../../src/index.js";
import { createRealEngine } from "../../src/testing/create-real-engine.js";

interface CountOnly {
  count_entities: () => number;
}

describe("wasm surface mapError", () => {
  it("mapError types the surface prefix only", async () => {
    const loaded = await import("@gwenjs/core/bridge");
    expect(loaded.useWasmSurface).toBeTypeOf("function");
    const handle = await createRealEngine({ variant: "light", maxEntities: 4 });
    try {
      const surface = defineWasmSurface<CountOnly>({
        id: "map-error",
        exports: ["count_entities"] as const,
        codePrefix: "MYPLUGIN:",
      });
      const view = handle.engine.run(() => useWasmSurface(surface));
      const typed = Object.assign(new Error("x"), { code: "MYPLUGIN:BAD" });
      const mapped = view.mapError(typed, "n");
      expect(mapped).not.toBe(typed);
      expect(mapped).toBeInstanceOf(GwenWasmError);
      if (!(mapped instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
      expect(mapped.code).toBe("MYPLUGIN:BAD");
      expect(mapped.exportName).toBe("n");
      const other = Object.assign(new Error("y"), { code: "OTHER:BAD" });
      expect(view.mapError(other, "n")).toBe(other);
      const bare = Object.assign(new Error("z"), { code: "MYPLUGIN" });
      expect(view.mapError(bare, "n")).toBe(bare);
      const core = Object.assign(new Error("core"), {
        code: CoreErrorCodes.INVALID_SHARED_BUFFER,
      });
      const coreMapped = view.mapError(core, "n");
      expect(coreMapped).not.toBe(core);
      expect(coreMapped).toBeInstanceOf(GwenWasmError);
      if (!(coreMapped instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
      expect(coreMapped.code).toBe(CoreErrorCodes.INVALID_SHARED_BUFFER);
      const text = "MYPLUGIN:BAD";
      expect(view.mapError(text, "n")).toBe(text);
      const plain = { code: "MYPLUGIN:BAD" };
      expect(view.mapError(plain, "n")).toBe(plain);
      const noCode = new Error("plain");
      expect(view.mapError(noCode, "n")).toBe(noCode);
      const panic = view.mapError(new WebAssembly.RuntimeError("unreachable"), "n");
      expect(panic).toBeInstanceOf(GwenWasmPanicError);
      expect(panic).not.toBeInstanceOf(GwenWasmError);
      if (!(panic instanceof GwenWasmPanicError)) throw new Error("expected GwenWasmPanicError");
      expect(panic.exportName).toBe("n");
      let next: unknown;
      try {
        handle.bridge.createEntity();
      } catch (error: unknown) {
        next = error;
      }
      expect(next).toBeInstanceOf(GwenWasmPanicError);
      expect(next).not.toBeInstanceOf(GwenWasmError);
    } finally {
      await handle.dispose();
    }
  });
});
