import { expect, expectTypeOf, test } from "vitest";

import { defineWasmSurface, useWasmSurface } from "../../src/bridge/index.js";

interface CountOnly {
  count_entities: () => number;
}
import { createRealEngine } from "../../tests/integration-wasm/harness.js";
import { measureAllocations } from "./measure.js";

const CALLS = 400;
const REPEATS = 15;
const WARMUP_LOOPS = 10;

function medianOf(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] ?? Number.NaN;
  if (sorted.length % 2 === 1) return upper;
  return ((sorted[mid - 1] ?? Number.NaN) + upper) / 2;
}

test("exports call allocates at most 16 B, call more", async () => {
  const loaded = await import("@gwenjs/core/bridge");
  expect(loaded.useWasmSurface).toBeTypeOf("function");
  const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
  try {
    const surface = defineWasmSurface<CountOnly>({
      id: "alloc-gate",
      exports: ["count_entities"] as const,
      codePrefix: "GATE:",
    });
    const view = handle.engine.run(() => useWasmSurface(surface));
    const name = "count_entities";
    const read = (): number => {
      try {
        return view.exports.count_entities();
      } catch (error: unknown) {
        const mapped = view.mapError(error, name);
        if (mapped instanceof Error) throw mapped;
        throw mapped;
      }
    };
    const direct: number[] = [];
    const wrapped: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const plain = await measureAllocations(
        () => {
          for (let i = 0; i < CALLS; i++) read();
        },
        { warmup: WARMUP_LOOPS, ops: CALLS },
      );
      if (plain.gcCount === 0) direct.push(plain.bytesPerOp);
      const viaCall = await measureAllocations(
        () => {
          for (let i = 0; i < CALLS; i++) {
            view.call("count_entities", () => view.exports.count_entities());
          }
        },
        { warmup: WARMUP_LOOPS, ops: CALLS },
      );
      if (viaCall.gcCount === 0) wrapped.push(viaCall.bytesPerOp);
    }
    expect(direct.length).toBeGreaterThanOrEqual(3);
    expect(wrapped.length).toBeGreaterThanOrEqual(3);
    const directMedian = medianOf(direct);
    const callMedian = medianOf(wrapped);
    expect(directMedian, `exports measured ${String(directMedian)} B`).toBeLessThanOrEqual(16);
    expect(callMedian, `call measured ${String(callMedian)} B`).toBeGreaterThan(16);
    expectTypeOf(view.exports.count_entities).returns.toEqualTypeOf<number>();
  } finally {
    await handle.dispose();
  }
}, 300_000);
