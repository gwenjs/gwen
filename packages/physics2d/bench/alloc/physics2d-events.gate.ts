/** Reading 1,024 collision events with their normals allocates nothing. Real WASM, Node 22. */
import { afterAll, expect, test } from "vitest";
import { measureAllocations } from "@gwenjs/core/testing";
import { readCollisionEvents } from "@gwenjs/physics-core";

import { PHYSICS2D_WASM_EVENT_STRIDE, type InternalCollisionEvent } from "../../src/types/index";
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

test("reading 1,024 events with normals allocates nothing", async () => {
  const world = await openWorld(0, { maxEntities: 2 * EVENTS });
  const physics = world.engine.inject("physics2d");
  // Colliders with and without an id, as in a game: the reader adds and drops those fields.
  const ball = (kind: "fixed" | "dynamic", x: number, y: number, colliderId?: number) => {
    const id = world.engine.createEntity();
    physics.addRigidBody(id, kind, x, y);
    physics.addBallCollider(id, 1, colliderId === undefined ? {} : { colliderId });
  };
  for (let pair = 0; pair < EVENTS; pair += 1) {
    const x = (pair % 32) * 10;
    const y = Math.floor(pair / 32) * 10;
    ball("fixed", x, y, pair % 3 === 0 ? undefined : 1);
    // Offset on both axes: an oblique normal.
    ball(
      "dynamic",
      x + 0.3 + (pair % 7) * 0.1,
      y + 0.5 + (pair % 5) * 0.1,
      pair % 2 ? undefined : 2,
    );
  }
  await world.advance(1);
  expect(world.wasm.physics_get_collision_event_count()).toBe(EVENTS);

  const stride = PHYSICS2D_WASM_EVENT_STRIDE;
  const start = world.wasm.physics_get_collision_events_ptr();
  const view = new DataView(world.memory.buffer, start, EVENTS * stride);
  const layout = { stride, idWidth: 4 } as const;
  const pool = Array.from({ length: EVENTS }, (): InternalCollisionEvent => {
    return { slotA: 0, slotB: 0, started: false };
  });

  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    const report = await measureAllocations(
      () => {
        for (let read = 0; read < READS; read += 1) {
          readCollisionEvents(view, EVENTS, pool, layout);
        }
      },
      { warmup: WARMUP, ops: READS * EVENTS },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  const median = [...samples].sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
  const fractional = pool.filter(
    ({ normal }) =>
      normal !== undefined && !Number.isInteger(normal.x) && !Number.isInteger(normal.y),
  ).length;
  console.log(`${median.toFixed(2)} B per event, ${fractional} normals with fractional x and y`);
  expect(median).toBeLessThan(MAX_BYTES_PER_EVENT);
  expect(fractional).toBeGreaterThanOrEqual(MIN_FRACTIONAL);
});
