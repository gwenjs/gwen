/** Reading `contact.otherGroup` costs no memory per contact. Real WASM, Node 22. */
import { afterAll, expect, test } from "vitest";
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { measureAllocations } from "@gwenjs/core/testing";
import { entityIndex } from "@gwenjs/schema";
import * as physics2d from "../../src/index";
import { disposeWorlds, openWorld } from "../../tests/support/build-world";

/** Each pair has one actor that listens. */
const PAIRS = 800;
/** The two scenes compared: the difference is per contact, the fixed cost of a frame cancels. */
const FEW = 400;
/** Even: a sample ends with every pair apart, as it started. */
const FRAMES = 2;
const REPEATS = 15;
const WARMUP = 30;
const MAX_BYTES_PER_CONTACT = 1;
const Groups = physics2d.defineCollisions({ player: ["enemy"], enemy: [] });
afterAll(disposeWorlds);

test("2d otherGroup cost", async () => {
  const world = await openWorld(0, { maxEntities: 2 * PAIRS });
  const physics = world.engine.inject("physics2d");
  // What each listener found: the fixed ball is of `enemy`, the mover of `player`.
  let own = 0;
  let any = 0;
  world.engine.run(() =>
    physics2d.onAnyContact((_a, _b, contact) => {
      const expected = contact.otherCollider === 1 ? Groups.enemy : Groups.player;
      if (contact.otherGroup === expected) any += 1;
    }),
  );
  const movers: number[] = [];
  const at = (pair: number) => ({ x: (pair % 20) * 10, y: Math.floor(pair / 20) * 10 });
  const Mover = defineActor(definePrefab([]), () => {
    const id = useEntityId();
    const { x, y } = at(movers.length);
    physics.addRigidBody(id, "dynamic", x + 4, y);
    physics.addBallCollider(id, 1, { colliderId: 2, group: Groups.player });
    movers.push(entityIndex(id));
    physics2d.onContact((_other, contact) => {
      if (contact.otherGroup === Groups.enemy) own += 1;
    });
  });
  await world.engine.use(Mover._plugin);
  for (let pair = 0; pair < PAIRS; pair += 1) {
    const { x, y } = at(pair);
    const fixed = world.engine.createEntity();
    physics.addRigidBody(fixed, "fixed", x, y);
    physics.addBallCollider(fixed, 1, { colliderId: 1, group: Groups.enemy });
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
      world.wasm.physics_teleport_body(slot, home.x + offset, home.y);
      world.wasm.physics_set_linear_velocity(slot, 0, 0);
    }
    await world.advance(1);
    events += world.wasm.physics_get_collision_event_count();
  };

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
  own = 0;
  any = 0;
  let contacts = 0;
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    for (const scene of scenes) {
      const { bytes, clean, perFrame } = await sample(scene.touching);
      expect(perFrame).toBe(scene.touching);
      contacts += (scene.touching * (WARMUP + 1) * FRAMES) / 2;
      if (clean) scene.bytes.push(bytes);
    }
  }
  // Half of the events are starts: each listener found the group of each one.
  expect([own, any]).toEqual([contacts, contacts]);
  const medians = scenes.map(({ bytes }) => {
    expect(bytes.length).toBeGreaterThanOrEqual(3);
    return [...bytes].sort((a, b) => a - b)[bytes.length >> 1] ?? Number.NaN;
  });
  const [, few = Number.NaN, many = Number.NaN] = medians;
  const perContact = (many - few) / (PAIRS - FEW);
  console.log(`${perContact.toFixed(2)} B per contact; frame bytes: ${medians.join(", ")}`);
  expect(perContact).toBeLessThan(MAX_BYTES_PER_CONTACT);
});
