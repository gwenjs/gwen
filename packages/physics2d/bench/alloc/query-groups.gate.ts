/**
 * `castRay` with `out` and a `groups` list of a group and a layer name allocates nothing.
 * Real WASM, Node 22.
 */
import { setFlagsFromString } from "node:v8";
import { afterAll, beforeAll, expect, test } from "vitest";

import "../../src/augment";
import { defineCollisions } from "../../src/index";
import { castRay } from "../../src/composables/cast-ray";
import { Physics2DPlugin } from "../../src/plugin/index";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";

/** The same order of optimization at each run, as in `physics2d-raycast.gate.ts`. */
setFlagsFromString("--invocation-count-for-turbofan=1000");

/** Calls per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
const WARMUP_LOOPS = 10;
/**
 * Highest accepted heap bytes per `castRay`. One boxed number is 16 B, so one allocation is over
 * it. Lower it from measured runs only.
 */
const MAX_BYTES_PER_RAY = 4;

const Groups = defineCollisions({ enemy: [], ground: [] });
/** Integer inputs, as in `physics2d-raycast.gate.ts`. */
const ORIGIN = { x: 0, y: 0 };
const DIRECTION = { x: 1, y: 0 };

let handle: RealEngineHandle;

beforeAll(async () => {
  handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  const layers = { wall: 8 };
  await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 }, layers }));
  const physics = handle.engine.inject("physics2d");
  const ball = handle.engine.createEntity();
  physics.addRigidBody(ball, "fixed", 20, 0);
  physics.addBallCollider(ball, 8, { group: Groups.enemy });
  await handle.advance(2, 1 / 60);
});

afterAll(async () => {
  await handle.dispose();
});

test("castRay with a group list allocates nothing", async () => {
  const physics = handle.engine.inject("physics2d");
  const out = castRay(physics, { origin: ORIGIN, direction: DIRECTION });
  const options = { origin: ORIGIN, direction: DIRECTION, groups: [Groups.enemy, "wall"] };
  /** A new origin at each cast, written in the same object. */
  const cast = () => {
    ORIGIN.x = (ORIGIN.x + 1) % 7;
    ORIGIN.y = (ORIGIN.y + 1) % 5;
    castRay(physics, options, out);
  };
  /** What the list hits, or the error it throws. */
  const hit = () => {
    try {
      cast();
      return out.hit;
    } catch (err: unknown) {
      return err;
    }
  };
  expect(hit()).toBe(true);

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
  expect(samples.length).toBeGreaterThanOrEqual(3);
  const bytes = [...samples].sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
  console.log(`${bytes.toFixed(2)} B per castRay with a group list`);
  expect(bytes).toBeLessThanOrEqual(MAX_BYTES_PER_RAY);
});
