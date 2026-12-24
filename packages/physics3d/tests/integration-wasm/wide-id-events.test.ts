/** A 3D collider id above 65,535 arrives whole in an event. Real WASM, through the plugin. */
import { afterEach, describe, expect, it } from "vitest";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { onSensorEnter, onSensorExit, type CollisionContact } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";

const BOX = { type: "box" as const, halfX: 0.5, halfY: 0.5, halfZ: 0.5 };
const at = (x: number, y = 0) => ({ x, y, z: 0 });

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

async function openWorld() {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32, physicsHz: 60 });
  const { engine } = handle;
  try {
    await engine.use(Physics3DPlugin({ gravity: at(0) }));
    opened.push(handle);
  } finally {
    if (!opened.includes(handle)) await handle.dispose();
  }
  const physics = engine.inject("physics3d");
  const contacts: CollisionContact[] = [];
  engine.hooks.hook("physics:collision", (batch) => {
    for (const contact of batch) contacts.push({ ...contact });
  });
  /** The one collider id of each entity. */
  const ids = new Map<EntityId, number>();
  /** A fixed sensor and a dynamic box on it, one collider each. */
  const pair = (place: number, sensorId: number, boxId: number) => {
    const sensor = engine.createEntity();
    const box = engine.createEntity();
    const initialPosition = at(place * 10);
    physics.createBody(sensor, { kind: "fixed", initialPosition });
    physics.addCollider(sensor, { shape: BOX, isSensor: true, colliderId: sensorId });
    physics.createBody(box, { kind: "dynamic", initialPosition });
    physics.addCollider(box, { shape: BOX, colliderId: boxId });
    ids.set(sensor, sensorId).set(box, boxId);
    return { sensor, box };
  };
  const advance = () => handle.advance(2, 1 / 60);
  /** The ids each contact carries, and the ids its two entities were given. */
  const carried = () => contacts.map((c) => [c.started, c.aColliderId, c.bColliderId]);
  const given = () => contacts.map((c) => [c.started, ids.get(c.entityA), ids.get(c.entityB)]);
  return { engine, physics, contacts, ids, pair, advance, carried, given };
}

describe("physics3d collider ids above 65,535 through the real WASM", () => {
  it("a collider id above 65,535 arrives whole in an event", async () => {
    const world = await openWorld();
    const wide = [65_535, 65_536, 65_543, 0xfffffffe];
    const pairs = [
      world.pair(0, 65_535, 65_536),
      world.pair(1, 65_536, 65_535),
      world.pair(2, 65_543, 0xfffffffe),
      world.pair(3, 0xfffffffe, 65_543),
    ];
    await world.advance();
    for (const { box } of pairs) world.physics.setBodyState(box, { position: { y: 100 } });
    await world.advance();

    expect(world.carried()).toEqual(world.given());
    for (const started of [true, false]) {
      const batch = world.contacts.filter((c) => c.started === started);
      expect(batch).toHaveLength(4);
      expect(new Set(batch.map((c) => c.aColliderId))).toEqual(new Set(wide));
      expect(new Set(batch.map((c) => c.bColliderId))).toEqual(new Set(wide));
    }
  });

  it("the end of a removed collider keeps its whole id", async () => {
    const world = await openWorld();
    const pairs = [world.pair(0, 65_543, 0xfffffffe), world.pair(1, 65_536, 100_000)];
    await world.advance();
    const starts = world.contacts.splice(0);
    // Side A of the first pair, side B of the second one.
    const gone = pairs.map(({ sensor }, index) => {
      const start = starts.find((c) => c.entityA === sensor || c.entityB === sensor);
      const entity = index === 0 ? start?.entityA : start?.entityB;
      const colliderId = entity === undefined ? undefined : world.ids.get(entity);
      if (entity === undefined || colliderId === undefined) throw new Error("expected a start");
      return { entity, colliderId };
    });
    for (const { entity, colliderId } of gone) world.physics.removeCollider(entity, colliderId);
    await world.advance();

    expect(world.carried()).toEqual(world.given());
    expect(world.contacts.map((c) => c.started)).toEqual([false, false]);
    const sides = gone.map(({ entity }) =>
      world.contacts.some((c) => c.entityA === entity) ? "a" : "b",
    );
    expect(sides).toEqual(["a", "b"]);
  });

  it("sensor 65,543 goes active and back without moving sensor 7", async () => {
    const world = await openWorld();
    const { engine, physics } = world;
    const zone = engine.createEntity();
    const intruder = engine.createEntity();
    physics.createBody(zone, { kind: "fixed", initialPosition: at(0) });
    physics.addCollider(zone, { shape: BOX, isSensor: true, colliderId: 65_543 });
    // Same entity, out of the intruder's reach.
    physics.addCollider(zone, { shape: BOX, isSensor: true, colliderId: 7, offsetX: 10 });
    physics.createBody(intruder, { kind: "dynamic", initialPosition: at(0) });
    physics.addCollider(intruder, { shape: BOX, colliderId: 1 });
    const heard: string[] = [];
    engine.run(() => {
      for (const id of [65_543, 7]) {
        onSensorEnter(id, () => void heard.push(`enter ${id}`));
        onSensorExit(id, () => void heard.push(`exit ${id}`));
      }
    });
    const states = () => [65_543, 7].map((id) => physics.getSensorState(zone, id));
    const idle = { contactCount: 0, isActive: false };

    await world.advance();
    expect(states()).toEqual([{ contactCount: 1, isActive: true }, idle]);
    expect(heard).toEqual(["enter 65543"]);

    physics.setBodyState(intruder, { position: { y: 100 } });
    await world.advance();
    expect(states()).toEqual([idle, idle]);
    expect(heard).toEqual(["enter 65543", "exit 65543"]);
  });
});
