import { expect, test } from "vitest";

import * as actorEntry from "../../src/actor/index";
import { defineActor, definePrefab, useActor, useActorLookup } from "../../src/actor/index";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

/**
 * Passes per sample. A sample also reads fixed bytes that are not the lookup's: 504 B for the
 * measure itself, 1,648 to 3,904 B in the first five samples, and 18 to 24 kB when V8 installs
 * optimized code inside a sample (`code_space` and `trusted_space` grow). At 400 passes the median
 * reached those bytes by chance: 8.96 B per pass in 1 run of 200, 9.76 in 1 of 1,000. At 4,000
 * passes (40,000 warm-up passes per sample) 1,000 runs had no sample over 6,472 B and every median
 * was 504 B.
 */
const PASSES = 4000;
const REPEATS = 15;
const WARMUP_LOOPS = 10;

/**
 * Highest accepted heap bytes per pass: `get` hit, `get` miss and `has` with one and with two
 * definitions. Measured on Node 22, real `light` WASM, median of 15 GC-free samples, 1,000 runs,
 * 4 in parallel: 0.126 B per pass in each (the 504 B of the measure). 1.26 is 5,040 B per sample,
 * ten times that; one object per pass is 16 B per pass or more. Lower it from runs only.
 */
const MAX_BYTES_PER_PASS = 1.26;

test("lookup allocation", async () => {
  expect(actorEntry).toHaveProperty("useActorLookup");
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const Enemy = defineActor("gate-lookup-enemy", definePrefab([]), () => ({}));
    const Boss = defineActor("gate-lookup-boss", definePrefab([]), () => ({}));
    for (const actor of [Enemy, Boss]) await handle.engine.use(actor.plugin);
    const id = handle.engine.run(() => useActor(Boss).spawn());
    const miss = handle.engine.createEntity();
    const one = handle.engine.run(() => useActorLookup(Boss));
    // The hit of two definitions is the second one: the walk goes past the first.
    const two = handle.engine.run(() => useActorLookup([Enemy, Boss]));
    let found = 0;
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(
        () => {
          for (let i = 0; i < PASSES; i++) {
            if (one.get(id) !== undefined && two.get(id) !== undefined) found++;
            if (one.get(miss) !== undefined || two.get(miss) !== undefined) found++;
            if (one.has(id) && two.has(id)) found++;
          }
        },
        { warmup: WARMUP_LOOPS, ops: PASSES },
      );
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(found).toBeGreaterThan(0);
    expect(samples.length).toBeGreaterThanOrEqual(3);
    const median = [...samples].sort((a, b) => a - b)[samples.length >> 1];
    process.stdout.write(`actor-lookup bytes per pass: ${String(median)}\n`);
    expect(median).toBeLessThanOrEqual(MAX_BYTES_PER_PASS);
  } finally {
    await handle.dispose();
  }
}, 300_000);
