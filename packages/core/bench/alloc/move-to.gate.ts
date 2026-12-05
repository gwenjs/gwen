import { expect, test } from "vitest";

import { defineLayout } from "../../src/actor/runtime/define-layout";
import { placeGroup } from "../../src/actor/runtime/place";
import { useLayout } from "../../src/actor/runtime/use-layout";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

/** `moveTo` calls per sample. Large enough that the per-sample cost vanishes in the average. */
const MOVES = 400;
const REPEATS = 15;
/** Untimed loops before each sample, so the median sample runs optimized code. */
const WARMUP_LOOPS = 10;

/**
 * Highest accepted heap bytes per `moveTo` call on a live placed entity, outside a chunk loop.
 *
 * Measured on Node 22, real `light` WASM, median of 15 GC-free samples, three runs each:
 * about 65 B per call when `_moveEntity` holds the deferred-move closure (a context per call),
 * about 1 B per call when that closure lives in its own function. The limit sits between the
 * two. Lower it from measured runs only.
 */
const MAX_BYTES_PER_MOVE = 33;

test("moveTo on a live placed entity stays within its bytes-per-call budget", async () => {
  const handle = await createRealEngine({ variant: "light", maxEntities: 4096 });
  try {
    const layout = defineLayout(() => ({ group: placeGroup({ at: [0, 0] }) }));
    const layoutHandle = await handle.engine.run(() => useLayout(layout, { lazy: true }));
    try {
      await layoutHandle.load();
      const group = layoutHandle.refs.group;
      // One argument for every call: the case measures moveTo, not an array literal per call.
      const pos: [number, number] = [1, 2];
      const samples: number[] = [];
      for (let repeat = 0; repeat < REPEATS; repeat++) {
        const report = await measureAllocations(
          () => {
            for (let i = 0; i < MOVES; i++) group.moveTo(pos);
          },
          { warmup: WARMUP_LOOPS, ops: MOVES },
        );
        if (report.gcCount === 0) samples.push(report.bytesPerOp);
      }
      expect(samples.length).toBeGreaterThanOrEqual(3);
      const median = medianOf(samples);
      expect(median, `moveTo measured ${String(median)} bytes per call`).toBeLessThanOrEqual(
        MAX_BYTES_PER_MOVE,
      );
    } finally {
      await layoutHandle.dispose();
    }
  } finally {
    await handle.dispose();
  }
}, 300_000);

/** Median: the first samples, still in unoptimized code, and a scavenge the observer misses do not move it. */
function medianOf(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] ?? Number.NaN;
  if (sorted.length % 2 === 1) return upper;
  return ((sorted[mid - 1] ?? Number.NaN) + upper) / 2;
}
