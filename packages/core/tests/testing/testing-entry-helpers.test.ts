import { describe, expect, it } from "vitest";
import { componentRegistryFor } from "../../src/engine/engine-component-registry.js";
import { setEntityDormant } from "../../src/engine/engine-internals.js";
import { computeSchemaLayout } from "../../src/schema.js";
import * as entry from "../../src/testing.js";
import { NO_MEMORY_WASM, wasmDataUrl } from "../integration-wasm/fixtures/transform-reader.js";

describe("testing entry helpers", () => {
  it("the entry exports the five helpers as the reference values", () => {
    expect(entry.computeSchemaLayout).toBe(computeSchemaLayout);
    expect(entry.componentRegistryFor).toBe(componentRegistryFor);
    expect(entry.setEntityDormant).toBe(setEntityDormant);
    expect(entry.NO_MEMORY_WASM).toBe(NO_MEMORY_WASM);
    expect(entry.wasmDataUrl).toBe(wasmDataUrl);
  });

  it("measureAllocations from the entry keeps its two errors", async () => {
    expect(typeof entry.measureAllocations).toBe("function");
    await expect(
      entry.measureAllocations(() => undefined, { warmup: 0, ops: 0 }),
    ).rejects.toMatchObject({
      code: "CORE:ALLOC_OPS_INVALID",
      message: expect.stringContaining(
        "[GWEN] measureAllocations: ops must be a positive integer.\n",
      ),
    });
    expect(Reflect.get(globalThis, "gc")).toBeUndefined();
    await expect(
      entry.measureAllocations(() => undefined, { warmup: 0, ops: 1 }),
    ).rejects.toMatchObject({
      code: "CORE:ALLOC_GC_MISSING",
      message: expect.stringContaining(
        "[GWEN] measureAllocations: run via pnpm test:alloc, --expose-gc is missing.\n",
      ),
    });
  });
});
