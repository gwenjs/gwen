import { expect, test } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { useSelf, type ActorSelf } from "../../src/actor/runtime/use-self";
import { defineComponent, Types } from "../../src/schema";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

/** `release()` calls per sample: one per actor of the pool. */
const RELEASES = 400;
const REPEATS = 15;
/** Unmeasured lives first, so the median sample runs optimized code. */
const WARMUP_LIVES = 20;

/**
 * The limit is the median of an empty window measured in the same run: the probe of
 * `measureAllocations` reads 1.26 B per call by itself, and `release()` of a pooled actor reads
 * the same on Node 22, real `light` WASM. It therefore allocates nothing.
 */
test("release() of a pooled actor allocates nothing", async () => {
  const handle = await createRealEngine({ variant: "light", maxEntities: 4096 });
  try {
    const { engine } = handle;
    const Body = defineComponent({ name: "UseSelfGateBody", schema: { x: Types.f32 } });
    const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
    const selves: ActorSelf[] = [];
    const Actor = defineActor("UseSelfGate", prefab, () => void selves.push(useSelf()));
    const Pool = defineActorPool(Actor, { size: RELEASES, warnThreshold: 2, criticalThreshold: 2 });
    await engine.use(Actor._plugin);
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    const acquireAll = (): void => {
      for (let i = 0; i < RELEASES; i++) pool.acquire();
    };
    const releaseAll = (): void => {
      for (let i = 0; i < selves.length; i++) selves[i]?.release();
    };
    const nothing = (): void => {
      for (let i = 0; i < selves.length; i++) selves[i];
    };
    await handle.advance(1, 1 / 60);
    acquireAll();
    for (let i = 0; i < WARMUP_LIVES; i++) {
      releaseAll();
      await engine.advance(1 / 60);
      acquireAll();
    }

    const samples: number[] = [];
    const empty: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(releaseAll, { warmup: 0, ops: RELEASES });
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
      const idle = await measureAllocations(nothing, { warmup: 0, ops: RELEASES });
      if (idle.gcCount === 0) empty.push(idle.bytesPerOp);
      await engine.advance(1 / 60);
      // Every release of the sample was taken.
      expect(pool.stats().active).toBe(0);
      acquireAll();
    }
    expect(Math.min(samples.length, empty.length)).toBeGreaterThanOrEqual(3);
    const median = medianOf(samples);
    const window = medianOf(empty);
    expect(median, `release() ${median} B per call, empty ${window} B`).toBeLessThanOrEqual(window);
  } finally {
    await handle.dispose();
  }
}, 300_000);

/** Median: the first samples and a scavenge the observer misses do not move it. */
function medianOf(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] ?? Number.NaN;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? Number.NaN) + upper) / 2;
}
