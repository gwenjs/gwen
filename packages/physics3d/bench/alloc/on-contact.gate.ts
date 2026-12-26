/** `onContact` in 1,000 actors costs no memory per contact, 400 contacts a frame. Real WASM, Node 22. */
import { afterAll, expect, test } from "vitest";
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { measureAllocations } from "@gwenjs/core/testing";
import { entityIndex } from "@gwenjs/schema";
import * as physics3d from "../../src/index";
import { disposeWorlds, openWorld } from "../../tests/support/build-world";

/** Each pair has one actor that listens. */
const PAIRS = 1000;
/** The two scenes compared: the difference is per contact, the fixed cost of a frame cancels. */
const FEW = 200;
const MANY = 400;
/** Even: a sample ends with every pair apart, as it started. */
const FRAMES = 2;
const REPEATS = 15;
const WARMUP = 30;
const MAX_BYTES_PER_CONTACT = 1;
afterAll(disposeWorlds);

test("3d onContact cost", async () => {
  expect(physics3d).toHaveProperty("onContact");
  const world = await openWorld(0, { maxEntities: 2 * PAIRS });
  const physics = world.engine.inject("physics3d");
  let starts = 0;
  const movers: number[] = [];
  const at = (pair: number) => ({ x: (pair % 20) * 10, y: Math.floor(pair / 20) * 10, z: 0 });
  const ball = (colliderId: number) => ({
    shape: { type: "sphere", radius: 1 } as const,
    colliderId,
  });
  const Mover = defineActor(definePrefab([]), () => {
    const id = useEntityId();
    const { x, y, z } = at(movers.length);
    const initialPosition = { x: x + 4, y, z };
    physics.createBody(id, { kind: "dynamic", initialPosition, colliders: [ball(2)] });
    movers.push(entityIndex(id));
    physics3d.onContact((_other, contact) => {
      // Every field is read: an unread one would cost nothing even if it did.
      const { self, otherCollider, normalX, normalY, normalZ } = contact ?? {};
      if (self === 2 && otherCollider === 1) starts += normalX !== normalY || normalZ !== 0 ? 1 : 0;
    });
  });
  await world.engine.use(Mover._plugin);
  for (let pair = 0; pair < PAIRS; pair += 1) {
    physics.createBody(world.engine.createEntity(), {
      kind: "fixed",
      initialPosition: at(pair),
      colliders: [ball(1)],
    });
    world.engine.run(() => Mover._plugin.spawn());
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
      const offset = meet ? (pair < touching ? 1.9 : 4.1) : 5.1;
      const x = home.x + offset;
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

  const scenes = [0, FEW, MANY].map((touching): { touching: number; bytes: number[] } => ({
    touching,
    bytes: [],
  }));
  for (const { touching } of scenes) await sample(touching);
  starts = 0;
  let contacts = 0;
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    for (const scene of scenes) {
      const { bytes, clean, perFrame } = await sample(scene.touching);
      expect(perFrame).toBe(scene.touching);
      contacts += (scene.touching * (WARMUP + 1) * FRAMES) / 2;
      if (clean) scene.bytes.push(bytes);
    }
  }
  // Half of the events are starts: each one was heard by its actor, and by no other.
  expect(starts).toEqual(contacts);
  const medians = scenes.map(({ bytes }) => {
    expect(bytes.length).toBeGreaterThanOrEqual(3);
    return [...bytes].sort((a, b) => a - b)[bytes.length >> 1] ?? Number.NaN;
  });
  const [, few = Number.NaN, many = Number.NaN] = medians;
  const perContact = (many - few) / (MANY - FEW);
  console.log(`${perContact.toFixed(2)} B per contact; frame bytes: ${medians.join(", ")}`);
  expect(perContact).toBeLessThan(MAX_BYTES_PER_CONTACT);
});
