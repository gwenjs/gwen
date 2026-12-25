import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { entityIndex } from "@gwenjs/schema";

import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DAPI } from "../../src/types/api";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { measureAllocations } from "@gwenjs/core/testing";

/** Service calls per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
/** Untimed loops before each sample, so the median sample runs optimized code. */
const WARMUP_LOOPS = 10;

/**
 * Highest accepted heap bytes per call of a command that returns nothing or a primitive.
 *
 * Measured on Node 22, real `physics3d` WASM, median of 15 GC-free samples, identical in three
 * runs: 1.26 B per call (the empty loop) with no allocation in the call. On the base, a call cost
 * 49.56 B (`applyTorque`) to 249.56 B (`setKinematicPosition`) and `setLinearVelocity` 673.58 B:
 * each made a rest array, a `{ eid, slot, handle }` guard object and an export closure. One of
 * them alone is over this limit. Lower it from measured runs only.
 */
const MAX_BYTES_PER_COMMAND = 16;

/**
 * Highest accepted heap bytes per `setLinearVelocity` call with a vector that lacks an axis: the
 * service reads the current velocity, and wasm-bindgen copies it into a new `Float32Array`.
 * Measured the same way: 313.26 B per call. With the three axes the read is skipped (a command row).
 */
const MAX_BYTES_PER_PARTIAL_VELOCITY = 329;

/**
 * Highest accepted heap bytes per `getLinearVelocity` or `getAngularVelocity` call: the result
 * object and the `Float32Array` copy of wasm-bindgen. Measured: 409.26 B per call.
 */
const MAX_BYTES_PER_GET_VELOCITY = 425;

/** Same for `getBodyState`: the parsed object graph and the copy. Measured: 817.96 B per call. */
const MAX_BYTES_PER_GET_BODY_STATE = 834;

/** Same for `getSensorState`: the result object and the BigInt unpacking. Measured: 89.26 B per call. */
const MAX_BYTES_PER_GET_SENSOR_STATE = 105;

/**
 * `getBodyState` then `setKinematicPosition` on one kinematic body, in that group's own engine.
 *
 * Measured on Node v22.23.3, median of 15 GC-free samples.
 * Three runs of this file: 937.3 B per call, identical. Limit is that median plus 16,
 * rounded up to 954. This file is what CI runs.
 * The same row alone (`-t "getBodyState then setKinematicPosition"`): 937.8 B once, then
 * 817.42 B on five runs. `getBodyState` in this file: 817.96 B on the three runs. Alone
 * (`-t "getBodyState' stays"`, so the pair row is not selected): 817.42 B on three runs.
 * Follow-up row PHY3D-KINEMATIC-PAIR-ALLOC (requested).
 */
const MAX_BYTES_PER_STATE_THEN_KINEMATIC = 954;

type Id = Parameters<Physics3DAPI["hasBody"]>[0];

/** Caller arguments, made once: a command that reads them allocates nothing. */
const POSITION = { x: 1, y: 2, z: 3 };
const ROTATION = { x: 0, y: 0, z: 0, w: 1 };
const VECTOR = { x: 0.01, y: 0.01, z: 0.01 };
/** A partial vector: the service reads the current velocity for the missing axes. */
const PARTIAL = { x: 0.01 };
/**
 * Vectors with one and two axes. A call that sees several shapes is where V8 boxes a number for
 * each axis it reads on a vector that lacks it.
 */
const ONE_AXIS = { x: 0.01 };
const TWO_AXES = { y: 0.01, z: 0.01 };

interface Context {
  readonly physics: Physics3DAPI;
  readonly kinematic: Id;
  readonly dynamic: Id;
  readonly slots: Uint32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
}

interface Row {
  readonly name: string;
  readonly limit: number;
  readonly call: (context: Context) => unknown;
}

const COMMANDS: readonly Row[] = [
  { name: "hasBody", limit: MAX_BYTES_PER_COMMAND, call: (c) => c.physics.hasBody(c.dynamic) },
  {
    name: "getBodyKind",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.getBodyKind(c.dynamic),
  },
  {
    name: "setKinematicPosition",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.setKinematicPosition(c.kinematic, POSITION),
  },
  {
    name: "setKinematicPosition with rotation",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.setKinematicPosition(c.kinematic, POSITION, ROTATION),
  },
  {
    name: "applyImpulse",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.applyImpulse(c.dynamic, VECTOR),
  },
  {
    name: "applyAngularImpulse",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.applyAngularImpulse(c.dynamic, VECTOR),
  },
  {
    name: "applyTorque",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.applyTorque(c.dynamic, VECTOR),
  },
  {
    name: "setLinearVelocity",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.setLinearVelocity(c.dynamic, VECTOR),
  },
  {
    name: "setAngularVelocity",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.setAngularVelocity(c.dynamic, VECTOR),
  },
  {
    name: "setLinearVelocity with one axis",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.setLinearVelocity(c.dynamic, ONE_AXIS),
  },
  {
    name: "setLinearVelocity with two axes",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.setLinearVelocity(c.dynamic, TWO_AXES),
  },
  {
    name: "setAngularVelocity with one axis",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.setAngularVelocity(c.dynamic, ONE_AXIS),
  },
  {
    name: "setAngularVelocity with two axes",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.setAngularVelocity(c.dynamic, TWO_AXES),
  },
  {
    name: "addForce",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.addForce(c.dynamic, VECTOR),
  },
  {
    name: "bulkStepKinematics",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.bulkStepKinematics(c.slots, c.vx, c.vy, c.vz, 1 / 60),
  },
  {
    name: "bulkStepKinematicRotations",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.bulkStepKinematicRotations(c.slots, c.vx, c.vy, c.vz, 1 / 60),
  },
];

const READS: readonly Row[] = [
  {
    name: "setLinearVelocity with a partial vector",
    limit: MAX_BYTES_PER_PARTIAL_VELOCITY,
    call: (c) => c.physics.setLinearVelocity(c.dynamic, PARTIAL),
  },
  {
    name: "getLinearVelocity",
    limit: MAX_BYTES_PER_GET_VELOCITY,
    call: (c) => c.physics.getLinearVelocity(c.dynamic),
  },
  {
    name: "getAngularVelocity",
    limit: MAX_BYTES_PER_GET_VELOCITY,
    call: (c) => c.physics.getAngularVelocity(c.dynamic),
  },
  {
    name: "getBodyState",
    limit: MAX_BYTES_PER_GET_BODY_STATE,
    call: (c) => c.physics.getBodyState(c.dynamic),
  },
  {
    name: "getSensorState",
    limit: MAX_BYTES_PER_GET_SENSOR_STATE,
    call: (c) => c.physics.getSensorState(c.dynamic, 1),
  },
];

/** One engine, the frame `useKinematicBody` actually runs: read the state, then aim the body. */
const OWN_ENGINE: readonly Row[] = [
  {
    name: "getBodyState then setKinematicPosition",
    limit: MAX_BYTES_PER_STATE_THEN_KINEMATIC,
    call: (c) => {
      const state = c.physics.getBodyState(c.kinematic);
      c.physics.setKinematicPosition(c.kinematic, POSITION);
      return state;
    },
  },
];

/** Every answer is kept, so a result object stays alive the way it does in game code. */
let sink: unknown;

let context: Context;

/**
 * One group per engine. Three runs of this file measure
 * `getBodyState then setKinematicPosition` at 937.3 B per call. Alone, that row measured
 * 817.42 B on five runs and 937.8 B on one. Its limit is the full-file median plus 16,
 * rounded up. This file is what CI runs.
 * Follow-up row PHY3D-KINEMATIC-PAIR-ALLOC (requested).
 */
function defineGroup(title: string, rows: readonly Row[]): void {
  describe(title, () => {
    let handle: RealEngineHandle | undefined;

    beforeAll(async () => {
      handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
      await handle.engine.use(Physics3DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0, z: 0 } }));
      const physics = handle.engine.inject("physics3d");
      const kinematic = handle.engine.createEntity();
      physics.createBody(kinematic, { kind: "kinematic" });
      const dynamic = handle.engine.createEntity();
      physics.createBody(dynamic, {
        kind: "dynamic",
        initialPosition: { x: 5, y: 5, z: 5 },
        colliders: [{ shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } }],
      });
      context = {
        physics,
        kinematic,
        dynamic,
        slots: new Uint32Array([entityIndex(kinematic)]),
        vx: new Float32Array([1]),
        vy: new Float32Array([0]),
        vz: new Float32Array([0]),
      };
      await handle.advance(2, 1 / 60);
      // The loop's call site must see every row before the first sample. Else the first row alone
      // makes it monomorphic, V8 inlines that row, and removes the rest array of the base's wrapper.
      for (const row of rows) driveCalls(row.call);
    });

    afterAll(async () => {
      await handle?.dispose();
    });

    test.each(rows)(
      "physics3d $name stays within its bytes-per-call budget",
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
        expect(median, `${name} measured ${String(median)} bytes per call`).toBeLessThanOrEqual(
          limit,
        );
      },
      300_000,
    );
  });
}

defineGroup("physics3d commands", COMMANDS);
defineGroup("physics3d reads", READS);
defineGroup("physics3d own engine", OWN_ENGINE);

/** One loop shape, shared by the pre-pass and the samples, so its call site is megamorphic like a game loop. */
function driveCalls(call: Row["call"]): void {
  for (let i = 0; i < CALLS; i++) sink = call(context);
}

/** Median: the first samples, still in unoptimized code, and a scavenge the observer misses do not move it. */
function medianOf(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] ?? Number.NaN;
  if (sorted.length % 2 === 1) return upper;
  return ((sorted[mid - 1] ?? Number.NaN) + upper) / 2;
}
