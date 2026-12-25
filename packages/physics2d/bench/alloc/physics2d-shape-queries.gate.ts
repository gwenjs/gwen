/**
 * `castShape` with `out` allocates nothing, with fractional answers that change at each call.
 * Real WASM, Node 22.
 */
import { setFlagsFromString } from "node:v8";
import { afterAll, beforeAll, expect, test } from "vitest";

import "../../src/augment";
import * as physics2d from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { RaycastResult } from "../../src/types/index";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";

/** The order of optimization of the bad case at each run, as in `physics2d-raycast.gate.ts`. */
setFlagsFromString("--invocation-count-for-turbofan=1000");

/** Calls per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
const WARMUP_LOOPS = 10;
/**
 * Highest accepted heap bytes per `castShape`. One boxed number is 16 B, so one allocation is over
 * it. Lower it from measured runs only.
 */
const MAX_BYTES_PER_CAST = 4;
/** An integer is stored in the field itself and hides an allocation: most answers are not. */
const MIN_FRACTIONAL = 300;

/** Integer inputs, as in the ray gate. The answers are fractional: a ball, hit off its centre. */
const ORIGIN = { x: 0, y: 0 };
const DIRECTION = { x: 1, y: 0 };

/** A new origin at each cast, written in the same object. */
function moving() {
  ORIGIN.x = (ORIGIN.x + 1) % 7;
  ORIGIN.y = (ORIGIN.y + 1) % 5;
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

test("castShape into out allocates nothing", async () => {
  expect(typeof physics2d.castShape).toBe("function");
  const physics = handle.engine.inject("physics2d");
  const options = {
    shape: { type: "box", w: 2, h: 2 },
    origin: ORIGIN,
    direction: DIRECTION,
  } satisfies physics2d.CastShapeOpts;
  const out: RaycastResult = physics2d.castShape(physics, options);
  const bytes = await bytesPerCall(() => {
    moving();
    physics2d.castShape(physics, options, out);
  });
  let fractional = 0;
  for (let i = 0; i < CALLS; i++) {
    moving();
    physics2d.castShape(physics, options, out);
    if (out.hit && !Number.isInteger(out.distance)) fractional += 1;
  }
  console.log(`${bytes.toFixed(2)} B per castShape into out, ${fractional} fractional distances`);
  expect(bytes).toBeLessThanOrEqual(MAX_BYTES_PER_CAST);
  expect(fractional).toBeGreaterThanOrEqual(MIN_FRACTIONAL);
});
