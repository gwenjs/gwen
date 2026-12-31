import { expect, test } from "vitest";

import * as actorEntry from "../../src/actor/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  defineTrait,
  useActor,
  useActorPool,
  useTrait,
  useTraitOf,
} from "../../src/actor/index";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

/** Passes and repeats of `actor-lookup.gate.ts`, for the same fixed bytes of the measure. */
const PASSES = 4000;
const REPEATS = 15;
const WARMUP_LOOPS = 10;

/**
 * Highest accepted heap bytes per pass: one read that hits, one of an actor with no trait and one
 * of an actor asleep in its pool. The limit of `actor-lookup.gate.ts`: 5,040 B per sample, where
 * one object per pass is 16 B per pass or more. Lower it from runs only.
 */
const MAX_BYTES_PER_PASS = 1.26;

test("trait allocation", async () => {
  expect(actorEntry).toHaveProperty("defineTrait");
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const { engine } = handle;
    const trait = defineTrait<{ n: number }>("gate");
    const given = { n: 1 };
    const Unit = defineActor("gate-trait-unit", definePrefab([]), () => useTrait(trait, given));
    const Plain = defineActor("gate-trait-plain", definePrefab([]), () => ({}));
    const Pooled = defineActor("gate-trait-pooled", definePrefab([]), () => useTrait(trait, given));
    const Pool = defineActorPool(Pooled, { size: 1 });
    for (const actor of [Unit, Plain, Pooled]) await engine.use(actor.plugin);
    await engine.use(Pool.plugin);
    const hit = engine.run(() => useActor(Unit).spawn());
    const plain = engine.run(() => useActor(Plain).spawn());
    const pool = engine.run(() => useActorPool(Pool));
    const asleep = pool.acquire();
    pool.release(asleep);
    await handle.advance(1, 1 / 60);
    const read = engine.run(() => useTraitOf(trait));
    expect([read(hit), read(plain), read(asleep)]).toEqual([given, undefined, undefined]);

    let found = 0;
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(
        () => {
          for (let i = 0; i < PASSES; i++) {
            if (read(hit) !== undefined) found++;
            if (read(plain) !== undefined || read(asleep) !== undefined) found++;
          }
        },
        { warmup: WARMUP_LOOPS, ops: PASSES },
      );
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(found).toBeGreaterThan(0);
    expect(samples.length).toBeGreaterThanOrEqual(3);
    const median = [...samples].sort((a, b) => a - b)[samples.length >> 1];
    process.stdout.write(`trait bytes per pass: ${String(median)}\n`);
    expect(median).toBeLessThanOrEqual(MAX_BYTES_PER_PASS);
  } finally {
    await handle.dispose();
  }
}, 300_000);
