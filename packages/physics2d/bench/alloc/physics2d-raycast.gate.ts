/**
 * `castRay` with `out` and the step of `useRaycast` allocate nothing, with fractional answers that
 * change at each call. Real WASM, Node 22.
 */
import { setFlagsFromString } from "node:v8";
import { afterAll, beforeAll, expect, test } from "vitest";

import "../../src/augment";
import * as physics2d from "../../src/index";
import { castRay } from "../../src/composables/cast-ray";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { RaycastResult } from "../../src/types/index";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";

/**
 * Which function V8 optimizes first decides what it inlines into `cast`, and a machine under load
 * changes that order. This threshold gives the order of the bad case at each run: without it a
 * boxed glue number passes or fails by chance.
 */
setFlagsFromString("--invocation-count-for-turbofan=1000");

/** Calls per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
const WARMUP_LOOPS = 10;
/**
 * Highest accepted heap bytes per `castRay`. One boxed number is 16 B, so one allocation is over
 * it. Measured on Node 22: 1.26 B (the empty loop). Lower it from measured runs only.
 */
const MAX_BYTES_PER_RAY = 4;
/** An integer is stored in the field itself and hides an allocation: most answers are not. */
const MIN_FRACTIONAL = 300;

/**
 * Integer inputs: a fractional number passed to the wasm glue may be boxed by the caller, as
 * in `physics2d-service.gate.ts`. The answers are fractional: a ball, hit off its centre.
 */
const ORIGIN = { x: 0, y: 0 };
const DIRECTION = { x: 1, y: 0 };
let fractional = 0;

/** A new origin at each cast, written in the same object. */
function moving() {
  ORIGIN.x = (ORIGIN.x + 1) % 7;
  ORIGIN.y = (ORIGIN.y + 1) % 5;
  return ORIGIN;
}

let handle: RealEngineHandle;

beforeAll(async () => {
  handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
  const physics = handle.engine.inject("physics2d");
  const ball = handle.engine.createEntity();
  physics.addRigidBody(ball, "fixed", 20, 0);
  physics.addBallCollider(ball, 8, { colliderId: 7 });
  await handle.advance(2, 1 / 60);
});

afterAll(async () => {
  await handle.dispose();
});

/** Median heap bytes per call of `run`, over the samples with no collection. */
async function bytesPerCall(run: () => void): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(
      () => {
        for (let i = 0; i < CALLS; i++) run();
      },
      { warmup: WARMUP_LOOPS, ops: CALLS },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return [...samples].sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}

test("castRay into out allocates nothing", async () => {
  const physics = handle.engine.inject("physics2d");
  const out: RaycastResult = castRay(physics, { origin: ORIGIN, direction: DIRECTION });
  const options = { origin: ORIGIN, direction: DIRECTION };
  const bytes = await bytesPerCall(() => {
    moving();
    castRay(physics, options, out);
  });
  for (let i = 0; i < CALLS; i++) {
    moving();
    castRay(physics, options, out);
    if (out.hit && !Number.isInteger(out.distance)) fractional += 1;
  }
  console.log(`${bytes.toFixed(2)} B per castRay into out, ${fractional} fractional distances`);
  expect(bytes).toBeLessThanOrEqual(MAX_BYTES_PER_RAY);
  expect(fractional).toBeGreaterThanOrEqual(MIN_FRACTIONAL);
});

test("castRay into out allocates nothing with a changing maxDist", async () => {
  const physics = handle.engine.inject("physics2d");
  const options = { origin: ORIGIN, direction: DIRECTION, maxDist: 99.5 };
  const out: RaycastResult = castRay(physics, options);
  let turn = 0;
  /** A new origin, and a fractional `maxDist` that differs from the one of the cast before. */
  const next = () => {
    moving();
    turn = (turn + 1) % 11;
    options.maxDist = 99.5 + turn * 0.25;
  };
  const bytes = await bytesPerCall(() => {
    next();
    castRay(physics, options, out);
  });
  let hits = 0;
  for (let i = 0; i < CALLS; i++) {
    next();
    castRay(physics, options, out);
    if (out.hit && !Number.isInteger(out.distance)) hits += 1;
  }
  console.log(`${bytes.toFixed(2)} B per castRay with a changing maxDist, ${hits} fractional`);
  expect(bytes).toBeLessThanOrEqual(MAX_BYTES_PER_RAY);
  expect(hits).toBeGreaterThanOrEqual(MIN_FRACTIONAL);
});

const DT = 1 / 60;
const FRAMES = 100;
const RAYS = 64;
/**
 * Highest accepted heap bytes per ray per frame, over the same frames with no ray. One boxed number
 * is 16 B, so one allocation per ray is over it. Lower it from measured runs only.
 */
const MAX_BYTES_PER_HELD_RAY = 4;

test("64 rays allocate nothing", async () => {
  expect(typeof physics2d.useRaycast).toBe("function");

  /** Median heap bytes per frame, over the samples with no collection. */
  const bytesPerFrame = async () => {
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(() => handle.advance(FRAMES, DT), {
        warmup: WARMUP_LOOPS,
        ops: FRAMES,
      });
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(samples.length).toBeGreaterThanOrEqual(3);
    return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
  };

  const bare = await bytesPerFrame();
  // A new origin at each cast, not whole, written in the same object.
  const at = { x: 0.5, y: 0.5 };
  let casts = 0;
  const origin = () => {
    casts += 1;
    at.x = (casts % 89) * 0.0625 + 0.03;
    at.y = (casts % 83) * 0.03125 + 0.01;
    return at;
  };
  const rays = handle.engine.run(() =>
    Array.from({ length: RAYS }, () => physics2d.useRaycast({ origin, direction: DIRECTION })),
  );
  const held = await bytesPerFrame();

  const distances = new Set<number>();
  for (let frame = 0; frame < 20; frame++) {
    await handle.advance(1, DT);
    for (const ray of rays) if (!Number.isInteger(ray.distance)) distances.add(ray.distance);
  }
  for (const ray of rays) ray.dispose();

  const perRay = (held - bare) / RAYS;
  console.log(
    `frame ${bare.toFixed(2)} B with no ray, ${held.toFixed(2)} B with ${RAYS}: ` +
      `${perRay.toFixed(2)} B per ray, ${distances.size} fractional distances`,
  );
  expect(distances.size).toBeGreaterThan(RAYS);
  expect(perRay).toBeLessThanOrEqual(MAX_BYTES_PER_HELD_RAY);
});
