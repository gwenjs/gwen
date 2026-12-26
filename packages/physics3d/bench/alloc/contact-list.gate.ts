/** 400 3D contacts a frame that nobody listens to cost no memory per contact. Real WASM, Node 22. */
import { afterAll, expect, test } from "vitest";
import { measureAllocations } from "@gwenjs/core/testing";
import { entityIndex } from "@gwenjs/schema";

import { disposeWorlds, openWorld } from "../../tests/support/build-world";

const PAIRS = 400;
/** Even: a sample ends with every pair apart, as it started. */
const FRAMES = 2;
const REPEATS = 15;
const WARMUP = 30;
const MAX_BYTES_PER_CONTACT = 1;

afterAll(disposeWorlds);

test("3d unheard cost", async () => {
  const world = await openWorld(0, { maxEntities: 2 * PAIRS });
  const physics = world.engine.inject("physics3d");
  const movers: number[] = [];
  const at = (pair: number) => ({ x: (pair % 20) * 10, y: Math.floor(pair / 20) * 10, z: 0 });
  const ball = (colliderId: number, isSensor: boolean) => ({
    shape: { type: "sphere", radius: 1 } as const,
    colliderId,
    isSensor,
  });
  for (let pair = 0; pair < PAIRS; pair += 1) {
    const { x, y, z } = at(pair);
    physics.createBody(world.engine.createEntity(), {
      kind: "fixed",
      initialPosition: { x, y, z },
      colliders: [ball(1, true)],
    });
    const mover = world.engine.createEntity();
    physics.createBody(mover, {
      kind: "dynamic",
      initialPosition: { x: x + 4, y, z },
      colliders: [ball(2, false)],
    });
    movers.push(entityIndex(mover));
  }
  const homes = movers.map((_slot, pair) => at(pair));

  let frames = 0;
  let events = 0;
  /** One frame: every mover goes to `near`, or back to 5 away, then one step. */
  const frame = async (near: number) => {
    const offset = frames % 2 === 0 ? near : 5;
    frames += 1;
    for (let pair = 0; pair < PAIRS; pair += 1) {
      const home = homes[pair];
      const slot = movers[pair];
      if (home === undefined || slot === undefined) continue;
      const x = home.x + offset;
      world.wasm.physics3d_set_body_state(slot, x, home.y, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0);
    }
    await world.handle.advance(1, 1 / 60);
  };
  // After the plugin's step, before its dispatch consumes the events.
  world.engine.hooks.hook("engine:before-update", () => {
    events += world.wasm.physics3d_get_collision_event_count();
  });

  /** Heap bytes of one frame, and its events. `near` 0.5 touches; 4 moves as much and misses. */
  const sample = async (near: number) => {
    events = 0;
    const report = await measureAllocations(
      async () => {
        for (let index = 0; index < FRAMES; index += 1) await frame(near);
      },
      { warmup: WARMUP, ops: FRAMES },
    );
    const perFrame = events / ((WARMUP + 1) * FRAMES);
    return { bytes: report.bytesPerOp, clean: report.gcCount === 0, perFrame };
  };

  await sample(0.5);
  await sample(4);
  const touching: number[] = [];
  const missing: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    const touched = await sample(0.5);
    const missed = await sample(4);
    expect([touched.perFrame, missed.perFrame]).toEqual([PAIRS, 0]);
    if (touched.clean) touching.push(touched.bytes);
    if (missed.clean) missing.push(missed.bytes);
  }
  expect(Math.min(touching.length, missing.length)).toBeGreaterThanOrEqual(3);
  const median = (values: number[]) =>
    [...values].sort((a, b) => a - b)[values.length >> 1] ?? Number.NaN;
  const perContact = (median(touching) - median(missing)) / PAIRS;
  console.log(
    `${perContact.toFixed(2)} B per contact; a frame with none ${median(missing).toFixed(0)} B, ` +
      `with ${PAIRS} ${median(touching).toFixed(0)} B`,
  );
  expect(perContact).toBeLessThan(MAX_BYTES_PER_CONTACT);
});
