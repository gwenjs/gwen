import { expect, test } from "vitest";

import * as actorEntry from "../../src/actor/index";
import { defineActor, definePrefab, useActor, useActorLookup } from "../../src/actor/index";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

/** Passes per sample. Large enough that the per-sample cost vanishes in the average. */
const PASSES = 400;
const REPEATS = 15;
const WARMUP_LOOPS = 10;

/**
 * Highest accepted heap bytes per pass: `get` hit, `get` miss and `has`, on one lookup.
 * Placeholder until measured.
 */
const MAX_BYTES_PER_PASS = 0;

test("lookup allocation", async () => {
  expect(actorEntry).toHaveProperty("useActorLookup");
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const Enemy = defineActor("gate-lookup-enemy", definePrefab([]), () => ({}));
    const Boss = defineActor("gate-lookup-boss", definePrefab([]), () => ({}));
    await handle.engine.use(Enemy.plugin);
    await handle.engine.use(Boss.plugin);
    const id = handle.engine.run(() => useActor(Boss).spawn());
    const miss = handle.engine.createEntity();
    // The hit of two definitions is the second one: the walk goes past the first.
    const cases = [
      ["one definition", handle.engine.run(() => useActorLookup(Boss))],
      ["two definitions", handle.engine.run(() => useActorLookup([Enemy, Boss]))],
    ] as const;
    for (const [name, lookup] of cases) {
      let found = 0;
      const samples: number[] = [];
      for (let repeat = 0; repeat < REPEATS; repeat++) {
        const report = await measureAllocations(
          () => {
            for (let i = 0; i < PASSES; i++) {
              if (lookup.get(id) !== undefined) found++;
              if (lookup.get(miss) !== undefined) found++;
              if (lookup.has(id)) found++;
            }
          },
          { warmup: WARMUP_LOOPS, ops: PASSES },
        );
        if (report.gcCount === 0) samples.push(report.bytesPerOp);
      }
      expect(found).toBeGreaterThan(0);
      expect(samples.length).toBeGreaterThanOrEqual(3);
      const median = [...samples].sort((a, b) => a - b)[samples.length >> 1];
      process.stdout.write(`actor-lookup ${name} bytes per pass: ${String(median)}\n`);
      expect(median, name).toBeLessThanOrEqual(MAX_BYTES_PER_PASS);
    }
  } finally {
    await handle.dispose();
  }
}, 300_000);
