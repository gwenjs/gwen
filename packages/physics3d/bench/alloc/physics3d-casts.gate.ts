/**
 * Heap bytes of the 3D queries: `castRay`, and one step of a `useRaycast`, a `useShapeCast` and a
 * `useOverlap` slot. Each cast is a hit with a fractional distance, each overlap holds an entity,
 * and the origin changes at each query. Real WASM, Node 22.
 *
 * `castShape` has no row: it does not measure the same at each run (898.26 B in most, 913.32 or
 * 929.46 B in others, with or without `--invocation-count-for-turbofan=1000`). Its WASM call is
 * the one of the `useShapeCast` row.
 */
import { setFlagsFromString } from "node:v8";
import { afterAll, beforeAll, expect, test } from "vitest";

import "../../src/augment";
import { useOverlap } from "../../src/composables/use-overlap";
import { useRaycast } from "../../src/composables/use-raycast";
import { useShapeCast } from "../../src/composables/use-shape-cast";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DColliderShape } from "../../src/types/colliders";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";

/**
 * What V8 inlines changes from one run to the next with a machine under load, and a query that is
 * not inlined keeps the objects it would else drop. This small budget gives the worst inlining at
 * each run: without it an object made at each call passes or fails by chance.
 */
setFlagsFromString("--max-inlined-bytecode-size=100");

/** Calls per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const FRAMES = 100;
const REPEATS = 15;
const WARMUP_LOOPS = 10;
/** Slots of one composable in the measured step: at most 64. */
const SLOTS = 32;
const DT = 1 / 60;
const MAX_DIST = 100;
/** A whole distance would hide a boxed number: most answers are not whole. */
const MIN_FRACTIONAL = 300;

/**
 * Highest accepted heap bytes per call: the result object, the answer array of wasm-bindgen and,
 * for a shape, the encoded shape. For a composable, per slot per step, over the step with no slot.
 *
 * Measured on Node v22.23.2, median of 15 GC-free samples, 24 runs of this file on macOS arm64,
 * 12 of them with `--single-threaded`:
 * - `castRay`: 601.26 B, 24 times;
 * - `useRaycast`: 335.56 B, 24 times;
 * - `useShapeCast`: 359.56 B, 24 times;
 * - `useOverlap`: -0.55 B, 24 times (no byte: the noise of the step with no slot).
 * Each limit is at most 16 B over the lowest of them. Lower a limit from measured runs only.
 */
const MAX_BYTES = {
  castRay: 617,
  useRaycast: 351,
  useShapeCast: 375,
  useOverlap: 8,
};

/** Integers: a fractional number passed to the wasm glue may be boxed by the caller. */
const ORIGIN = { x: 0, y: 0, z: 0 };
const DIRECTION = { x: 1, y: 0, z: 0 };
/** An integer radius, for the same reason: it is a number passed to the glue of the shape cast. */
const PROBE: Physics3DColliderShape = { type: "sphere", radius: 1 };
/** Reaches the ball from each origin. */
const AREA: Physics3DColliderShape = { type: "sphere", radius: 16 };
/** The steps after a measure at which each slot is read. */
const CHECKED = 20;

/** A new origin at each cast, written in the same object. */
function moving() {
  ORIGIN.x = (ORIGIN.x + 1) % 7;
  ORIGIN.y = (ORIGIN.y + 1) % 5;
  ORIGIN.z = (ORIGIN.z + 1) % 3;
  return ORIGIN;
}

let handle: RealEngineHandle;

beforeAll(async () => {
  handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
  await handle.engine.use(Physics3DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0, z: 0 } }));
  const physics = handle.engine.inject("physics3d");
  // A ball, so each origin hits it at its own distance.
  const ball = handle.engine.createEntity();
  physics.createBody(ball, { kind: "fixed", initialPosition: { x: 20, y: 0, z: 0 } });
  physics.addCollider(ball, { shape: { type: "sphere", radius: 8 } });
  await handle.advance(2, DT);
});

afterAll(async () => {
  await handle?.dispose();
});

function medianOf(samples: readonly number[]): number {
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return [...samples].sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}

/** Median heap bytes per call of `cast`, over the samples with no collection. */
async function bytesPerCall(cast: () => void): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(
      () => {
        for (let i = 0; i < CALLS; i++) cast();
      },
      { warmup: WARMUP_LOOPS, ops: CALLS },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  return medianOf(samples);
}

/** Median heap bytes per step, over the samples with no collection. */
async function bytesPerFrame(): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(() => handle.advance(FRAMES, DT), {
      warmup: WARMUP_LOOPS,
      ops: FRAMES,
    });
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  return medianOf(samples);
}

/** How many of `CALLS` casts are hits with a fractional distance. */
function fractionalHits(cast: () => number | undefined): number {
  let fractional = 0;
  for (let i = 0; i < CALLS; i++) {
    const distance = cast();
    if (distance !== undefined && !Number.isInteger(distance)) fractional += 1;
  }
  return fractional;
}

/**
 * Heap bytes per slot per step of `SLOTS` slots made by `register`, over `bare`, the step with none,
 * and how many times a slot `answers` at the `CHECKED` steps after it.
 */
async function held<Slot extends { dispose(): void }>(
  bare: number,
  register: () => Slot,
  answers: (slot: Slot) => boolean,
): Promise<{ bytes: number; answered: number }> {
  const slots = handle.engine.run(() => Array.from({ length: SLOTS }, register));
  const bytes = ((await bytesPerFrame()) - bare) / SLOTS;
  let answered = 0;
  for (let frame = 0; frame < CHECKED; frame++) {
    await handle.advance(1, DT);
    for (const slot of slots) {
      if (answers(slot)) answered += 1;
    }
  }
  for (const slot of slots) slot.dispose();
  return { bytes, answered };
}

/** A hit with a fractional distance. */
function fractionalHit(slot: { readonly hit: boolean; readonly distance: number }): boolean {
  return slot.hit && !Number.isInteger(slot.distance);
}

test("a 3d cast stays within its bytes-per-call budget under a small inlining budget", async () => {
  const physics = handle.engine.inject("physics3d");
  const ray = () => physics.castRay(moving(), DIRECTION, MAX_DIST);
  const direct = {
    castRay: { bytes: await bytesPerCall(ray), answered: fractionalHits(() => ray()?.distance) },
  };

  const bare = await bytesPerFrame();
  const measured = {
    ...direct,
    useRaycast: await held(
      bare,
      () => useRaycast({ origin: moving, direction: DIRECTION }),
      fractionalHit,
    ),
    useShapeCast: await held(
      bare,
      () => useShapeCast({ shape: PROBE, origin: moving, direction: DIRECTION }),
      fractionalHit,
    ),
  };
  const overlaps = await held(
    bare,
    () => useOverlap({ shape: AREA, origin: moving }),
    (slot) => slot.count > 0,
  );

  console.log(
    Object.entries({ ...measured, useOverlap: overlaps })
      .map(([name, { bytes, answered }]) => `${name} ${bytes.toFixed(2)} B, ${answered}`)
      .join("; "),
  );
  for (const { answered } of Object.values(measured)) {
    expect(answered).toBeGreaterThanOrEqual(MIN_FRACTIONAL);
  }
  // Each slot holds the ball at each checked step.
  expect(overlaps.answered).toBe(SLOTS * CHECKED);
  const { castRay, useRaycast: heldRay, useShapeCast: heldSweep } = measured;
  expect({
    castRay: Math.max(castRay.bytes, MAX_BYTES.castRay),
    useRaycast: Math.max(heldRay.bytes, MAX_BYTES.useRaycast),
    useShapeCast: Math.max(heldSweep.bytes, MAX_BYTES.useShapeCast),
    useOverlap: Math.max(overlaps.bytes, MAX_BYTES.useOverlap),
  }).toEqual(MAX_BYTES);
});
