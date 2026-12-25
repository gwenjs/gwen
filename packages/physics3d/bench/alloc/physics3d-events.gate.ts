/** Reading 1,024 3D collision events with their normals allocates nothing. Real WASM, Node 22. */
import { afterAll, expect, test } from "vitest";
import { measureAllocations } from "@gwenjs/core/testing";
import { readCollisionEvents, type InternalCollisionEvent } from "@gwenjs/physics-core";

import { EVENT_STRIDE_3D } from "../../src/plugin/constants";
import { copyWasmEvents, createStagedEventBuffer } from "../../src/plugin/event-staging";
import { disposeWorlds, openWorld } from "../../tests/support/build-world";

const EVENTS = 1024;
/** Decodes of the whole buffer per sample. */
const READS = 20;
const REPEATS = 15;
const WARMUP = 10;
/** Measured on Node 22: 0.01 B per event with the normal in its own object. */
const MAX_BYTES_PER_EVENT = 1;
/** An integer is stored in the field itself and hides an allocation: most normals are not. */
const MIN_FRACTIONAL = 900;

afterAll(disposeWorlds);

/** The median heap bytes per event of `READS` calls of `run`, over the samples with no GC. */
async function bytesPerEvent(run: () => void): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    const report = await measureAllocations(
      () => {
        for (let read = 0; read < READS; read += 1) run();
      },
      { warmup: WARMUP, ops: READS * EVENTS },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return [...samples].sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}

test("reading 1,024 3D events with normals allocates nothing", async () => {
  const world = await openWorld(0, { maxEntities: 2 * EVENTS });
  const physics = world.engine.inject("physics3d");
  // Colliders with and without an id, as in a game: the reader adds and drops those fields.
  const ball = (
    kind: "fixed" | "dynamic",
    x: number,
    y: number,
    z: number,
    colliderId?: number,
  ) => {
    physics.createBody(world.engine.createEntity(), {
      kind,
      initialPosition: { x, y, z },
      colliders: [
        {
          shape: { type: "sphere", radius: 1 },
          ...(colliderId === undefined ? {} : { colliderId }),
        },
      ],
    });
  };
  for (let pair = 0; pair < EVENTS; pair += 1) {
    const x = (pair % 32) * 10;
    const y = Math.floor(pair / 32) * 10;
    ball("fixed", x, y, 0, pair % 3 === 0 ? undefined : 1);
    // Offset on the three axes: an oblique normal.
    ball(
      "dynamic",
      x + 0.3 + (pair % 7) * 0.1,
      y + 0.5 + (pair % 5) * 0.1,
      0.4 + (pair % 3) * 0.1,
      pair % 2 ? undefined : 2,
    );
  }
  world.wasm.physics3d_step(1 / 60);
  expect(world.wasm.physics3d_get_collision_event_count()).toBe(EVENTS);

  const stride = EVENT_STRIDE_3D;
  const start = world.wasm.physics3d_get_collision_events_ptr();
  const view = new DataView(world.memory.buffer, start, EVENTS * stride);
  const layout = { stride, idWidth: 4, flagsAt: 8 } as const;
  const pool = Array.from({ length: EVENTS }, (): InternalCollisionEvent => {
    return { slotA: 0, slotB: 0, started: false };
  });

  const median = await bytesPerEvent(() => {
    readCollisionEvents(view, EVENTS, pool, layout);
  });
  const fractional = pool.filter(
    ({ normal }) =>
      normal !== undefined &&
      !Number.isInteger(normal.x) &&
      !Number.isInteger(normal.y) &&
      !Number.isInteger(normal.z),
  ).length;
  // The staging copy is not the reader: its number is reported, not gated.
  const staged = createStagedEventBuffer();
  const copy = await bytesPerEvent(() => copyWasmEvents(staged, view, EVENTS));
  console.log(
    `${median.toFixed(2)} B per event, ${fractional} normals with fractional x, y and z; ` +
      `staging copy ${copy.toFixed(2)} B per event`,
  );
  expect(median).toBeLessThan(MAX_BYTES_PER_EVENT);
  expect(fractional).toBeGreaterThanOrEqual(MIN_FRACTIONAL);
});
