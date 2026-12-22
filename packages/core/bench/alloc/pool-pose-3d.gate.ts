import { uncheckedAt } from "@gwenjs/kit";
import { expect, test } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index";
import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity";
import { createRealEngine, type RealEngineHandle } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

const STEP = 1 / 60;
/** One sample: this many acquires, as many releases, and one frame. One op is one acquire. */
const WINDOW = 10_000;
const REPEATS = 7;
/** Unmeasured runs before each sample. */
const WARMUP = 6;

/**
 * Highest accepted heap bytes per acquire that reuses a slot with an integer pose. Measured net of
 * the empty frame on Node 22, real `light` WASM, three `pnpm test:alloc` runs: -0.27, -0.27,
 * -0.27 B.
 */
const MAX_BYTES_INTEGER = 1;
/**
 * Highest accepted heap bytes per acquire that reuses a slot with a fractional pose. The number is
 * bimodal: one process reads one mode. Measured net of the empty frame on Node 22, real `light`
 * WASM:
 * - high, about 112 B: 112.05, 112.05, 112.05 B in three `pnpm test:alloc` runs. It is more
 *   frequent under CPU load;
 * - low, about 0 B: -0.27 B in 4 runs of 6 of this test alone (111.73 B in the 2 others).
 * The unit suite read 176 B on the same path. A low reading is one mode, not a margin: lower this
 * limit only from many runs, some under CPU load, and CI runs.
 */
const MAX_BYTES_FRACTIONAL = 200;

const Tag = defineComponent({ name: "P3Pool3dAllocTag", schema: { v: Types.f32 } });

interface Spot {
  x: number;
  y: number;
  z: number;
  q?: { x: number; y: number; z: number; w: number };
}

const Integer = definePrefab([Tag], { init: (p: Spot, set) => set.at3d(p.x, p.y, p.z) });
const Turned = definePrefab([Tag], { init: (p: Spot, set) => set.at3d(p.x, p.y, p.z, p.q) });

/** The world pose of the 3D node of `id`: `none` when it has no node. */
function node3(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.transform3d_has?.(idx) !== true) return "none";
  const ptr = handle.bridge.allocSharedBuffer(40);
  const view = handle.engine.memory.view({
    name: "p3-pool-3d-alloc-node",
    type: "f32",
    ptr: () => ptr,
    length: () => 10,
  });
  try {
    wasm.transform3d_read_world?.(idx, ptr);
    const [x, y, z, qx, qy, qz, qw, sx, sy, sz] = view.array;
    return `${x},${y},${z} q=${qx},${qy},${qz},${qw} s=${sx},${sy},${sz}`;
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
  }
}

/** Median bytes per op of `run` over its GC-free samples, at least 3. */
async function medianBytes(run: () => Promise<void>): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(run, { warmup: WARMUP, ops: WINDOW });
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  samples.sort((a, b) => a - b);
  const low = samples[(samples.length - 1) >> 1] ?? Number.NaN;
  const high = samples[samples.length >> 1] ?? Number.NaN;
  return (low + high) / 2;
}

/** Bytes per acquire of a reuse of `prefab` at `spot`, minus an empty frame, and the node after. */
async function reuse(name: string, prefab: typeof Integer, spot: Spot) {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32_768 });
  try {
    await handle.advance(0, STEP);
    const Actor = defineActor(name, prefab, () => {});
    await handle.engine.use(Actor._plugin);
    const Pool = defineActorPool(Actor, { size: 2 * WINDOW });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => useActorPool(Pool));
    const held: EntityId[] = [];
    const churn = (): void => {
      for (let i = 0; i < WINDOW; i += 1) held[i] = pool.acquire(spot);
      for (let i = 0; i < WINDOW; i += 1) pool.release(uncheckedAt(held, i));
    };
    churn();
    await handle.advance(1, STEP);
    // The second churn takes released slots again.
    expect(churn).not.toThrow();
    await handle.advance(1, STEP);
    const empty = await medianBytes(() => handle.advance(1, STEP));
    const full = await medianBytes(async () => {
      churn();
      await handle.advance(1, STEP);
    });
    return { bytes: full - empty, node: node3(handle, uncheckedAt(held, 0)) };
  } finally {
    await handle.dispose();
  }
}

test("integer 3D reuse allocates nothing per acquire", async () => {
  const run = await reuse("p3-pool3d-alloc", Integer, { x: 7, y: 8, z: 9 });
  console.info(`integer 3D reuse: ${run.bytes} bytes per acquire`);
  expect(run.node).toBe("7,8,9 q=0,0,0,1 s=1,1,1");
  expect(run.bytes).toBeLessThan(MAX_BYTES_INTEGER);
});

test("fractional 3D reuse stays under its ceiling", async () => {
  const q = { x: 0.5, y: 0.5, z: 0.5, w: 0.5 };
  const run = await reuse("p3-pool3d-alloc-frac", Turned, { x: 7.5, y: 8.25, z: 9.1, q });
  console.info(`fractional 3D reuse: ${run.bytes} bytes per acquire`);
  expect(run.node).toBe(`7.5,8.25,${Math.fround(9.1)} q=0.5,0.5,0.5,0.5 s=1,1,1`);
  expect(run.bytes).toBeLessThan(MAX_BYTES_FRACTIONAL);
});
