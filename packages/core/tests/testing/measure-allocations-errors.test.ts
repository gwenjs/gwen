import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { measureAllocations } from "../../src/testing.js";

async function rejection(promise: Promise<unknown>): Promise<GwenError> {
  try {
    await promise;
  } catch (caught) {
    if (caught instanceof GwenError) return caught;
    throw caught;
  }
  throw new Error("measureAllocations resolved instead of rejecting");
}

/** The `what` text is the first line after the `[GWEN]` tag the class adds. */
function expectShape(error: GwenError): void {
  const first = error.message.split("\n")[0] ?? "";
  expect(first.startsWith("[GWEN] ")).toBe(true);
  expect(first.startsWith("[GWEN] [")).toBe(false);
  expect(first.endsWith(".")).toBe(true);
  expect(error.message).not.toContain("[ALLOC GATE]");
}

describe("measureAllocations errors", () => {
  it("zero ops rejects with CORE:ALLOC_OPS_INVALID", async () => {
    const error = await rejection(measureAllocations(() => undefined, { warmup: 0, ops: 0 }));
    expect(error.code).toBe("CORE:ALLOC_OPS_INVALID");
    expectShape(error);
  });

  it("negative warmup rejects with CORE:ALLOC_WARMUP_INVALID", async () => {
    const error = await rejection(measureAllocations(() => undefined, { warmup: -1, ops: 1 }));
    expect(error.code).toBe("CORE:ALLOC_WARMUP_INVALID");
    expectShape(error);
  });

  it("missing gc rejects with CORE:ALLOC_GC_MISSING", async () => {
    expect(Reflect.get(globalThis, "gc")).toBeUndefined();
    const error = await rejection(measureAllocations(() => undefined, { warmup: 0, ops: 1 }));
    expect(error.code).toBe("CORE:ALLOC_GC_MISSING");
    expectShape(error);
  });
});
