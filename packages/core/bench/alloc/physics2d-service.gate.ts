import { afterAll, beforeAll, expect, test } from "vitest";

import "../../../physics2d/src/augment";
import { moveKinematicByVelocity } from "../../../physics2d/src/helpers/movement";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI } from "../../../physics2d/src/types";
import { createRealEngine, type RealEngineHandle } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

/** Service calls per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
/** Untimed loops before each sample, so the median sample runs optimized code. */
const WARMUP_LOOPS = 10;

/**
 * Highest accepted heap bytes per call of a command that returns nothing or a primitive.
 *
 * Measured on Node 22, real `physics2d` WASM, median of 15 GC-free samples, identical in three
 * runs: 1.26 B per call (the empty loop) with no allocation in the call, 209.56 B per call on
 * the base, where each call made a rest array (48 B), a `{ id, slot }` guard object (40 B) and an
 * export closure (120 B). One of them alone is over this limit. Lower it from measured runs only.
 */
const MAX_BYTES_PER_COMMAND = 16;

/**
 * Highest accepted heap bytes per `getPosition` call with no `out`: the fresh result object only,
 * the pose is read from the engine's WASM scratch. Measured the same way: 97.26 B per call,
 * 409.26 B when wasm-bindgen copied the pose into a new `Float32Array`. With `out`, a read is a
 * command (`into out` rows). Lower it from measured runs only.
 */
const MAX_BYTES_PER_GET_POSITION = 113;

/** Same for `getLinearVelocity`: 73.26 B per call, 377.26 B with the `Float32Array` copy. */
const MAX_BYTES_PER_GET_VELOCITY = 89;

type Id = Parameters<Physics2DAPI["hasBody"]>[0];

/** Caller targets of the `into out` rows, made once: a read that fills them allocates nothing. */
const POSE_OUT = { x: 0, y: 0, rotation: 0 };
const VELOCITY_OUT = { x: 0, y: 0 };
/**
 * One world-unit per frame at 60 Hz. The step is the integer 1, so the sample counts the pose
 * and not a fresh number from a fractional sum. A fractional step allocates that number on every
 * call (17.26 B measured, with or without `out`): this row does not measure it.
 */
const VEL = { x: 60, y: 0 };

interface Row {
  readonly name: string;
  readonly limit: number;
  readonly call: (physics: Physics2DAPI, kinematic: Id, dynamic: Id) => unknown;
}

const ROWS: readonly Row[] = [
  { name: "getBodyKind", limit: MAX_BYTES_PER_COMMAND, call: (p, _k, d) => p.getBodyKind(d) },
  {
    name: "setKinematicPosition",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, k) => p.setKinematicPosition(k, 1, 2),
  },
  {
    name: "setKinematicPositionWithAngle",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, k) => p.setKinematicPositionWithAngle(k, 1, 2, 0.1),
  },
  {
    name: "moveKinematicByVelocity",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, k) => moveKinematicByVelocity(p, k, VEL, 1 / 60),
  },
  {
    name: "setLinearVelocity",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, _k, d) => p.setLinearVelocity(d, 1, 2),
  },
  {
    name: "applyImpulse",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, _k, d) => p.applyImpulse(d, 0.01, 0.01),
  },
  {
    name: "teleportBody",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, _k, d) => p.teleportBody(d, 5, 5),
  },
  {
    name: "setLinearDamping",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, _k, d) => p.setLinearDamping(d, 0.5),
  },
  { name: "getPosition", limit: MAX_BYTES_PER_GET_POSITION, call: (p, _k, d) => p.getPosition(d) },
  {
    name: "getLinearVelocity",
    limit: MAX_BYTES_PER_GET_VELOCITY,
    call: (p, _k, d) => p.getLinearVelocity(d),
  },
  {
    name: "getPosition into out",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, _k, d) => p.getPosition(d, POSE_OUT),
  },
  {
    name: "getLinearVelocity into out",
    limit: MAX_BYTES_PER_COMMAND,
    call: (p, _k, d) => p.getLinearVelocity(d, VELOCITY_OUT),
  },
];

/** Every answer is kept, so a result object stays alive the way it does in game code. */
let sink: unknown;

let handle: RealEngineHandle;
let physics: Physics2DAPI;
let kinematic: Id;
let dynamic: Id;

beforeAll(async () => {
  handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
  physics = handle.engine.inject("physics2d");
  kinematic = handle.engine.createEntity();
  physics.addRigidBody(kinematic, "kinematic", 0, 0);
  dynamic = handle.engine.createEntity();
  physics.addRigidBody(dynamic, "dynamic", 5, 5);
  physics.addBoxCollider(dynamic, 0.5, 0.5);
  await handle.advance(2, 1 / 60);
  // The loop's call site must see every row before the first sample. Else the first row alone makes
  // it monomorphic, V8 inlines that row, and removes the rest array of the base's wrapper.
  for (const row of ROWS) driveCalls(row.call);
});

afterAll(async () => {
  await handle.dispose();
});

test.each(ROWS)(
  "physics2d $name stays within its bytes-per-call budget",
  async ({ name, limit, call }) => {
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(
        () => {
          driveCalls(call);
        },
        { warmup: WARMUP_LOOPS, ops: CALLS },
      );
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(samples.length).toBeGreaterThanOrEqual(3);
    expect(sink === undefined || typeof sink !== "symbol").toBe(true);
    const median = medianOf(samples);
    expect(median, `${name} measured ${String(median)} bytes per call`).toBeLessThanOrEqual(limit);
  },
  300_000,
);

/** One loop shape, shared by the pre-pass and the samples, so its call site is megamorphic like a game loop. */
function driveCalls(call: Row["call"]): void {
  for (let i = 0; i < CALLS; i++) sink = call(physics, kinematic, dynamic);
}

/** Median: the first samples, still in unoptimized code, and a scavenge the observer misses do not move it. */
function medianOf(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] ?? Number.NaN;
  if (sorted.length % 2 === 1) return upper;
  return ((sorted[mid - 1] ?? Number.NaN) + upper) / 2;
}
