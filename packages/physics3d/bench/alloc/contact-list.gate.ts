/** A contact nobody listens to costs no memory in 3D: 800 a frame cost what 400 do. Real WASM, Node 22. */
import { afterAll, expect, test } from "vitest";
import { measureAllocations } from "@gwenjs/core/testing";
import { entityIndex } from "@gwenjs/schema";

import { onContact } from "../../src/index";
import { disposeWorlds, openWorld } from "../../tests/support/build-world";

const PAIRS = 800;
/** The two scenes compared: the difference is per contact, the fixed cost of a frame cancels. */
const FEW = 400;
/** Even: a sample ends with every pair apart, as it started. */
const FRAMES = 2;
const REPEATS = 15;
const WARMUP = 30;
const MAX_BYTES_PER_CONTACT = 1;

afterAll(disposeWorlds);

test("3d unheard cost", async () => {
  const world = await openWorld(0, { maxEntities: 2 * PAIRS });
  const physics = world.engine.inject("physics3d");
  // A consumer that left: the list is not built for it any more.
  world.engine.run(() => onContact(() => {}))();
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
  /** One frame, then one step: every mover moves, and the first `touching` ones meet and part. */
  const frame = async (touching: number) => {
    const meet = frames % 2 === 0;
    frames += 1;
    for (let pair = 0; pair < PAIRS; pair += 1) {
      const home = homes[pair];
      const slot = movers[pair];
      if (home === undefined || slot === undefined) continue;
      // Never an integer: V8 may box the number passed to WASM, and every pair has to pay for it
      // the same, touching or not.
      const x = home.x + (meet ? (pair < touching ? 0.5 : 4.1) : 5.1);
      world.wasm.physics3d_set_body_state(slot, x, home.y, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0);
    }
    await world.handle.advance(1, 1 / 60);
  };
  // After the plugin's step, before its dispatch consumes the events.
  world.engine.hooks.hook("engine:before-update", () => {
    events += world.wasm.physics3d_get_collision_event_count();
  });

  /** Heap bytes of one frame with `touching` contacts, and its events. */
  const sample = async (touching: number) => {
    events = 0;
    const report = await measureAllocations(
      async () => {
        for (let index = 0; index < FRAMES; index += 1) await frame(touching);
      },
      { warmup: WARMUP, ops: FRAMES },
    );
    const perFrame = events / ((WARMUP + 1) * FRAMES);
    return { bytes: report.bytesPerOp, clean: report.gcCount === 0, perFrame };
  };

  const scenes = [0, FEW, PAIRS].map((touching): { touching: number; bytes: number[] } => ({
    touching,
    bytes: [],
  }));
  for (const { touching } of scenes) await sample(touching);
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    for (const scene of scenes) {
      const { bytes, clean, perFrame } = await sample(scene.touching);
      expect(perFrame).toBe(scene.touching);
      if (clean) scene.bytes.push(bytes);
    }
  }
  const [none, few, many] = scenes.map(({ bytes }) => {
    expect(bytes.length).toBeGreaterThanOrEqual(3);
    return [...bytes].sort((a, b) => a - b)[bytes.length >> 1] ?? Number.NaN;
  });
  const perContact = ((many ?? Number.NaN) - (few ?? Number.NaN)) / (PAIRS - FEW);
  const fixed = (few ?? Number.NaN) - (none ?? Number.NaN) - FEW * perContact;
  console.log(
    `${perContact.toFixed(2)} B per contact, ${fixed.toFixed(0)} B fixed for a frame with contacts; ` +
      `frame bytes at 0, ${FEW}, ${PAIRS}: ${[none, few, many].join(", ")}`,
  );
  expect(perContact).toBeLessThan(MAX_BYTES_PER_CONTACT);
});
