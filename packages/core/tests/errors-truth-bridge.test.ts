import { describe, expect, it } from "vitest";

import { GwenWasmError } from "../src/index.js";
import { createRealEngine } from "../src/testing/create-real-engine.js";

interface CountOnly {
  count_entities: () => number;
}

const CODE = "CORE:HISTORY_BUFFERS_UNAVAILABLE";

describe("history code through the wasm surface", () => {
  it("history code becomes a GwenWasmError", async () => {
    const { defineWasmSurface, useWasmSurface } = await import("@gwenjs/core/bridge");
    const handle = await createRealEngine({ variant: "light", maxEntities: 4 });
    try {
      const surface = defineWasmSurface<CountOnly>({
        id: "history-code",
        exports: ["count_entities"] as const,
        codePrefix: "MYPLUGIN:",
      });
      const view = handle.engine.run(() => useWasmSurface(surface));
      const raw = Object.assign(new Error("history buffers cannot be allocated"), { code: CODE });
      let caught: unknown;
      try {
        view.call("count_entities", () => {
          throw raw;
        });
      } catch (error: unknown) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GwenWasmError);
      if (!(caught instanceof GwenWasmError)) return;
      expect(caught.code).toBe(CODE);
      expect(caught.exportName).toBe("count_entities");
      expect(caught.cause).toBe(raw);
    } finally {
      await handle.dispose();
    }
  });
});
