/**
 * A busy 2D step delivers every event the WASM buffer stores (1024), and the events it refuses
 * are counted and reported once per engine in a dev build. Every case runs on the real
 * `gwen-core` WASM through `createRealEngine` and the public API of the plugin.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { EntityId, GwenLogEntry } from "@gwenjs/schema";
import { Types } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { onContact } from "@gwenjs/physics-core";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DAPI, Physics2DConfig } from "../../src/types/index";

const STEP = 1 / 60;
const CODE = "PHYSICS2D:COLLISION_EVENTS_DROPPED";
/** Two entities per pair, for one pair more than the event buffer holds. */
const MAX_ENTITIES = 2 * 1025;

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  readonly entries: GwenLogEntry[];
  readonly errors: unknown[];
  /** The number of contacts `physics:collision` delivered so far. */
  delivered(): number;
}

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const errors: unknown[] = [];
  for (const handle of opened.splice(0)) {
    try {
      await handle.dispose();
    } catch (err: unknown) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
});

async function openWorld(config: Physics2DConfig = {}): Promise<World> {
  const entries: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: MAX_ENTITIES,
    physicsHz: 60,
    logger: { providers: [{ handle: (entry) => void entries.push(entry) }] },
  });
  let installed = false;
  try {
    await handle.engine.use(
      Physics2DPlugin({ maxEntities: MAX_ENTITIES, gravity: { x: 0, y: 0 }, ...config }),
    );
    opened.push(handle);
    installed = true;
  } finally {
    if (!installed) await handle.dispose();
  }
  const errors: unknown[] = [];
  let contacts = 0;
  handle.engine.hooks.hook("engine:error", (error) => {
    errors.push(error);
  });
  handle.engine.hooks.hook("physics:collision", (list) => {
    contacts += list.length;
  });
  return {
    handle,
    physics: handle.engine.inject("physics2d"),
    entries,
    errors,
    delivered: () => contacts,
  };
}

/** A fixed sensor and a dynamic box on it: one `started` event at the next step. */
function addPair(
  physics: Physics2DAPI,
  sensor: EntityId,
  box: EntityId,
  at: number,
  isSensor = true,
): void {
  physics.addRigidBody(sensor, "fixed", at * 100, 0);
  physics.addBoxCollider(sensor, 10, 10, { isSensor });
  physics.addRigidBody(box, "dynamic", at * 100, 0);
  physics.addBoxCollider(box, 10, 10);
}

interface Pair {
  readonly sensor: EntityId;
  readonly box: EntityId;
}

function addPairs(world: World, count: number): Pair[] {
  const pairs: Pair[] = [];
  for (let i = 0; i < count; i += 1) {
    const pair = {
      sensor: world.handle.engine.createEntity(),
      box: world.handle.engine.createEntity(),
    };
    addPair(world.physics, pair.sensor, pair.box, i);
    pairs.push(pair);
  }
  return pairs;
}

/** The warn lines of the dropped events warning, in order. */
function lines(world: World): string[] {
  return world.entries
    .filter((entry) => entry.level === "warn" && entry.message.startsWith(`[${CODE}]`))
    .map((entry) => entry.message);
}

describe("physics2d collision event capacity through the real WASM", () => {
  it("512 and 513 pairs starting in one step are all delivered", async () => {
    for (const count of [512, 513]) {
      const world = await openWorld();
      addPairs(world, count);
      await world.handle.advance(1, STEP);
      expect(world.errors).toEqual([]);
      expect(world.delivered()).toBe(count);
    }
  });

  it("1024 pairs are all delivered without a warning", async () => {
    const world = await openWorld();
    addPairs(world, 1024);
    await world.handle.advance(1, STEP);
    expect(world.errors).toEqual([]);
    expect(world.delivered()).toBe(1024);
    expect(world.physics.getCollisionEventsBatch().droppedSinceLastRead).toBe(0);
    expect(world.entries.filter((entry) => entry.level === "warn")).toEqual([]);
  });

  it("1025 pairs deliver 1024 and report one dropped event once", async () => {
    const world = await openWorld();
    addPairs(world, 1025);
    await world.handle.advance(1, STEP);
    expect(world.errors).toEqual([]);
    expect(world.delivered()).toBe(1024);
    const full = world.physics.getCollisionEventsBatch();
    expect(full.droppedSinceLastRead).toBe(1);
    expect(full.droppedNonCritical).toBe(1);
    expect(full.droppedCritical).toBe(0);
    await world.handle.advance(1, STEP);
    expect(world.physics.getCollisionEventsBatch().droppedSinceLastRead).toBe(0);
    expect(world.errors).toEqual([]);
  });

  it("an overflow warns in dev with the count and the limit and stays silent in prod", async () => {
    const world = await openWorld({ suspectWarnings: false });
    addPairs(world, 1025);
    await world.handle.advance(1, STEP);
    expect(world.delivered()).toBe(1024);
    expect(world.physics.getCollisionEventsBatch().droppedSinceLastRead).toBe(1);
    const reported = lines(world);
    expect(reported).toHaveLength(__GWEN_DEV__ ? 1 : 0);
    for (const line of reported) {
      expect(line).toContain("Events lost: 1.");
      expect(line).toContain("1024");
    }
  });

  it.runIf(__GWEN_DEV__)("the overflow warning is logged once per engine", async () => {
    const first = await openWorld();
    const pairs = addPairs(first, 1025);
    await first.handle.advance(1, STEP);
    expect(lines(first)).toHaveLength(1);
    // Every box leaves its sensor: 1025 `stopped` events, so the same engine overflows again.
    pairs.forEach(({ box }, i) => first.physics.teleportBody(box, i * 100, 500));
    await first.handle.advance(1, STEP);
    expect(first.physics.getCollisionEventsBatch().droppedSinceLastRead).toBe(1);
    expect(lines(first)).toHaveLength(1);

    const second = await openWorld();
    addPairs(second, 1025);
    await second.handle.advance(1, STEP);
    expect(lines(second)).toHaveLength(1);
    expect(lines(first)).toHaveLength(1);
  });

  it.runIf(__GWEN_DEV__)("a reinstalled plugin warns again on overflow", async () => {
    const world = await openWorld();
    const { engine } = world.handle;
    const pairs = addPairs(world, 1025);
    await world.handle.advance(1, STEP);
    expect(lines(world)).toHaveLength(1);

    await engine.unuse(Physics2DPlugin().name);
    await engine.use(Physics2DPlugin({ maxEntities: MAX_ENTITIES, gravity: { x: 0, y: 0 } }));
    const physics = engine.inject("physics2d");
    pairs.forEach(({ sensor, box }, i) => addPair(physics, sensor, box, i));
    await world.handle.advance(1, STEP);
    expect(physics.getCollisionEventsBatch().droppedSinceLastRead).toBe(1);
    expect(lines(world)).toHaveLength(2);
  });

  it("800 bullets touching 800 enemies run 800 onContact callbacks", async () => {
    const world = await openWorld();
    const { engine } = world.handle;
    const Position = defineComponent({
      name: "CollisionCapPosition",
      schema: { x: Types.f32, y: Types.f32 },
    });
    const calls: EntityId[] = [];
    const Bullet = defineActor(definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]), () => {
      const id = useEntityId();
      onContact(() => {
        calls.push(id);
      });
    });
    await engine.use(Bullet._plugin);
    for (let i = 0; i < 800; i += 1) {
      const bullet = engine.run(() => Bullet._plugin.spawn());
      // Solid: a sensor pair calls no `onContact`.
      addPair(world.physics, engine.createEntity(), bullet, i, false);
    }
    await world.handle.advance(1, STEP);
    expect(world.errors).toEqual([]);
    expect(calls).toHaveLength(800);
    expect(new Set(calls).size).toBe(800);
  });
});
