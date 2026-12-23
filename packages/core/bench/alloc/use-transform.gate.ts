import { expect, test } from "vitest";

import { defineActor, definePrefab, useTransform, useTransform3D } from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

/** Handle calls per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
/** Untimed loops before each sample, so the median sample runs optimized code. */
const WARMUP_LOOPS = 10;

/**
 * Highest accepted heap bytes per loop pass, by case. One pass is two writes and two position reads
 * on the actor's handle (2D, 3D), or the same pass on two engines in turn. The 2D pass also reads
 * two scales.
 *
 * Measured on the base (`8639e0211`) on Node 22, real `light` WASM, median of 15 GC-free samples,
 * three runs: 1.26, 1.26, 1.26 B per pass in the 2D, the 3D and the two-engine case. The limit is that median. A view built
 * per call would show here as a rise over it. Lower it from measured runs only.
 */
const MAX_BYTES_PER_PASS_2D = 1.26;
const MAX_BYTES_PER_PASS_3D = 1.26;
const MAX_BYTES_PER_PASS_TWO_ENGINES = 1.26;

/**
 * Highest accepted heap bytes per `engine.advance` frame when the actor holds a `useTransform`
 * handle and makes no call on it. The median includes the engine's own allocations per frame.
 * Measured on the base (`03b58e2b1`) on Node 22, real `light` WASM, median of 15 GC-free samples
 * of `ZERO_CALL_FRAMES` frames each, whole file run: 2834.28 B per frame on most runs, 2882.4 on
 * 5 of 40 runs (`_runFrame` held eight timer locals in every frame, 48 B more in the async frame
 * on those runs). The limit is the median of a run with the timers held in one object made only
 * when the engine is in debug. A view rebuilt per frame (two views, in an `engine:before-update`
 * hook of `useTransform`) measured 5075.42. Lower it from measured runs only.
 */
const MAX_BYTES_PER_PASS_ZERO_CALLS = 2778.7;
/** `engine.advance` calls per sample: `ops` of the sample equals this number. */
const ZERO_CALL_FRAMES = 400;
const ZERO_CALL_DT = 1 / 60;

interface Pass {
  (): void;
}

/** One actor with `useTransform` on `handle`. Returns the loop pass over its handle. */
async function spawn2D(handle: RealEngineHandle, name: string): Promise<Pass> {
  const Actor = defineActor(name, definePrefab([]), () => ({ transform: useTransform() }));
  await handle.engine.use(Actor._plugin);
  const id = Actor._plugin.spawn();
  const transform = Actor._instances.get(id)?.api?.transform;
  if (transform === undefined) throw new Error("actor did not return a transform");
  let sink = 0;
  return () => {
    transform.translate(1, 0);
    transform.setPosition(1, 2);
    sink +=
      transform.world.x + transform.worldRaw.y + transform.world.scaleX + transform.worldRaw.scaleY;
    if (sink === Number.NEGATIVE_INFINITY) throw new Error("unreachable");
  };
}

/** One actor with `useTransform3D` on `handle`. Returns the loop pass over its handle. */
async function spawn3D(handle: RealEngineHandle, name: string): Promise<Pass> {
  const Actor = defineActor(name, definePrefab([]), () => ({ transform: useTransform3D() }));
  await handle.engine.use(Actor._plugin);
  const id = Actor._plugin.spawn();
  const transform = Actor._instances.get(id)?.api?.transform;
  if (transform === undefined) throw new Error("actor did not return a transform");
  let sink = 0;
  return () => {
    transform.setPosition(1, 2, 3);
    transform.setScale(1, 1, 1);
    sink += transform.world.x + transform.world.y;
    if (sink === Number.NEGATIVE_INFINITY) throw new Error("unreachable");
  };
}

/** Median bytes per pass of `pass`, over GC-free samples. */
async function bytesPerPass(pass: Pass): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(
      () => {
        for (let i = 0; i < CALLS; i++) pass();
      },
      { warmup: WARMUP_LOOPS, ops: CALLS },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return medianOf(samples);
}

test("useTransform writes and world reads stay within their bytes-per-pass budget", async () => {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const median = await bytesPerPass(await spawn2D(handle, "gate-transform-2d"));
    process.stdout.write(`use-transform 2d bytes per pass: ${String(median)}\n`);
    expect(median, `2D pass measured ${String(median)} bytes`).toBeLessThanOrEqual(
      MAX_BYTES_PER_PASS_2D,
    );
  } finally {
    await handle.dispose();
  }
}, 300_000);

test("useTransform3D writes and world reads stay within their bytes-per-pass budget", async () => {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const median = await bytesPerPass(await spawn3D(handle, "gate-transform-3d"));
    process.stdout.write(`use-transform 3d bytes per pass: ${String(median)}\n`);
    expect(median, `3D pass measured ${String(median)} bytes`).toBeLessThanOrEqual(
      MAX_BYTES_PER_PASS_3D,
    );
  } finally {
    await handle.dispose();
  }
}, 300_000);

test("two engines in turn stay within the bytes-per-pass budget", async () => {
  const first = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const second = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const passA = await spawn2D(first, "gate-transform-a");
      const passB = await spawn2D(second, "gate-transform-b");
      const median = await bytesPerPass(() => {
        passA();
        passB();
      });
      process.stdout.write(`use-transform two engines bytes per pass: ${String(median)}\n`);
      expect(median, `two-engine pass measured ${String(median)} bytes`).toBeLessThanOrEqual(
        MAX_BYTES_PER_PASS_TWO_ENGINES,
      );
    } finally {
      await second.dispose();
    }
  } finally {
    await first.dispose();
  }
}, 300_000);

test("zero-call frames stay within the lowered budget", async () => {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const Actor = defineActor("gate-transform-idle", definePrefab([]), () => ({
      transform: useTransform(),
    }));
    await handle.engine.use(Actor._plugin);
    const id = Actor._plugin.spawn();
    if (Actor._instances.get(id)?.api?.transform === undefined) {
      throw new Error("actor did not return a transform");
    }
    await handle.advance(1, ZERO_CALL_DT);
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(
        () => handle.advance(ZERO_CALL_FRAMES, ZERO_CALL_DT),
        {
          warmup: WARMUP_LOOPS,
          ops: ZERO_CALL_FRAMES,
        },
      );
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(samples.length).toBeGreaterThanOrEqual(3);
    const median = medianOf(samples);
    process.stdout.write(`use-transform zero-call bytes per frame: ${String(median)}\n`);
    expect(median, `zero-call frame measured ${String(median)} bytes`).toBeLessThanOrEqual(
      MAX_BYTES_PER_PASS_ZERO_CALLS,
    );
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
