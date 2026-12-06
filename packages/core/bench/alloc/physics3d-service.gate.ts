import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { entityIndex } from "@gwenjs/schema";

import "../../../physics3d/src/augment";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import type { Physics3DAPI } from "../../../physics3d/src/types";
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
 * Measured on Node 22, real `physics3d` WASM, median of 15 GC-free samples, identical in three
 * runs: 1.26 B per call (the empty loop) with no allocation in the call. On the base, a call cost
 * 49.56 B (`applyTorque`) to 201.56 B (`addForce`), `hasBody` 97.56 B: each went through the Proxy
 * wrapper that `bindToEngine` put around the service; `addForce` also made an export closure. Lower it from measured runs only.
 */
const MAX_BYTES_PER_COMMAND = 16;

/** Same for `getSensorState`: the result object and the BigInt unpacking. Measured: 89.26 B per call. */
const MAX_BYTES_PER_GET_SENSOR_STATE = 105;

type Id = Parameters<Physics3DAPI["hasBody"]>[0];

/** Caller arguments, made once: a command that reads them allocates nothing. */
const VECTOR = { x: 0.01, y: 0.01, z: 0.01 };

interface Context {
  readonly physics: Physics3DAPI;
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
    name: "applyTorque",
    limit: MAX_BYTES_PER_COMMAND,
    call: (c) => c.physics.applyTorque(c.dynamic, VECTOR),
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
];

const READS: readonly Row[] = [
  {
    name: "getSensorState",
    limit: MAX_BYTES_PER_GET_SENSOR_STATE,
    call: (c) => c.physics.getSensorState(c.dynamic, 1),
  },
];

/** Every answer is kept, so a result object stays alive the way it does in game code. */
let sink: unknown;

let context: Context;

/** One group per engine. */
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
