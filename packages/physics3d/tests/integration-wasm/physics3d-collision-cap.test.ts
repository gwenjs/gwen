/**
 * A 3D step delivers every event the WASM buffer stores (1024). It counts the refused ones in the
 * `u32` right after the events, and a dev build reports them once per engine. Every case runs on
 * the real `gwen-core` WASM through `createRealEngine` and the public API of the plugin. A
 * production build logs nothing, so the warning cases run in the dev project only.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import type { EntityId, GwenLogEntry } from "@gwenjs/schema";
import "../../src/augment";
import type { WasmEnginePhysics3D } from "../../src/plugin/bridge";
import { EVENT_STRIDE_3D, MAX_EVENTS_3D } from "../../src/plugin/constants";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DAPI } from "../../src/types/api";

const STEP = 1 / 60;
const CODE = "PHYSICS3D:COLLISION_EVENTS_DROPPED";
/** Two entities per pair, for the largest case below. */
const MAX_ENTITIES = 2 * 1100;
const BOX = { type: "box" as const, halfX: 0.5, halfY: 0.5, halfZ: 0.5 };
const CONFIG = { maxEntities: MAX_ENTITIES, gravity: { x: 0, y: 0, z: 0 } };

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

async function openWorld() {
  const entries: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "physics3d",
    maxEntities: MAX_ENTITIES,
    physicsHz: 60,
    logger: { providers: [{ handle: (entry) => void entries.push(entry) }] },
  });
  const plugin = Physics3DPlugin(CONFIG);
  let installed = false;
  try {
    await handle.engine.use(plugin);
    opened.push(handle);
    installed = true;
  } finally {
    if (!installed) await handle.dispose();
  }
  const errors: unknown[] = [];
  /** The contacts `physics:collision` delivered so far. */
  const delivered = { started: 0, stopped: 0 };
  handle.engine.hooks.hook("engine:error", (error) => void errors.push(error));
  handle.engine.hooks.hook("physics:collision", (contacts) => {
    for (const contact of contacts) delivered[contact.started ? "started" : "stopped"] += 1;
  });
  const physics = handle.engine.inject("physics3d");
  return { handle, plugin, physics, entries, errors, delivered };
}

type World = Awaited<ReturnType<typeof openWorld>>;

interface Pair {
  readonly sensor: EntityId;
  readonly box: EntityId;
}

/** A fixed sensor and a dynamic box on it: one `started` event at the next step. */
function addPair(physics: Physics3DAPI, { sensor, box }: Pair, at: number): void {
  const initialPosition = { x: at * 10, y: 0, z: 0 };
  physics.createBody(sensor, { kind: "fixed", initialPosition });
  physics.addCollider(sensor, { shape: BOX, isSensor: true });
  physics.createBody(box, { kind: "dynamic", initialPosition });
  physics.addCollider(box, { shape: BOX });
}

function addPairs(world: World, count: number): Pair[] {
  const { engine } = world.handle;
  const pairs: Pair[] = [];
  for (let i = 0; i < count; i += 1) {
    const pair = { sensor: engine.createEntity(), box: engine.createEntity() };
    addPair(world.physics, pair, i);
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

function isPhysics3D(engine: object): engine is WasmEnginePhysics3D {
  return "physics3d_add_body" in engine;
}

/** The raw exports of this world, and a read of the refused `u32` after its event buffer. */
function rawWorld(world: World) {
  const { bridge } = world.handle;
  const raw = bridge.engine();
  if (!isPhysics3D(raw)) throw new Error("expected the physics3d bridge");
  const refused = (): number => {
    const memory = bridge.getLinearMemory();
    if (memory === null) throw new Error("expected a linear memory");
    const at = raw.physics3d_get_collision_events_ptr() + MAX_EVENTS_3D * EVENT_STRIDE_3D;
    return new DataView(memory.buffer).getUint32(at, true);
  };
  return { raw, refused };
}

describe("physics3d collision event capacity through the real WASM", () => {
  it.runIf(__GWEN_DEV__)(
    "1024 pairs are delivered in silence and one pair more is reported",
    async () => {
      const full = await openWorld();
      addPairs(full, 1024);
      await full.handle.advance(1, STEP);
      expect(full.errors).toEqual([]);
      expect(full.delivered.started).toBe(1024);
      expect(full.entries.filter((entry) => entry.level === "warn")).toEqual([]);

      const over = await openWorld();
      addPairs(over, 1025);
      await over.handle.advance(1, STEP);
      expect(over.delivered.started).toBe(1024);
      expect(lines(over)).toHaveLength(1);
    },
  );

  it.runIf(__GWEN_DEV__)("1025 pairs deliver 1024 and warn once with 1 and 1024", async () => {
    const world = await openWorld();
    const pairs = addPairs(world, 1025);
    await world.handle.advance(1, STEP);
    expect(world.delivered.started).toBe(1024);
    expect(lines(world)).toHaveLength(1);
    expect(lines(world)[0]).toContain("Events lost: 1.");
    expect(lines(world)[0]).toContain("at most 1024 collision events");

    // Every box leaves its sensor: 1025 `stopped` events, so the same engine overflows again.
    for (const { box } of pairs) world.physics.setBodyState(box, { position: { y: 100 } });
    await world.handle.advance(1, STEP);
    expect(world.delivered.stopped).toBe(1024);
    expect(lines(world)).toHaveLength(1);
    expect(world.errors).toEqual([]);
  });

  it.runIf(__GWEN_DEV__)("1100 pairs report 76 lost events", async () => {
    const world = await openWorld();
    addPairs(world, 1100);
    await world.handle.advance(1, STEP);
    expect(world.errors).toEqual([]);
    expect(world.delivered.started).toBe(1024);
    expect(lines(world)).toHaveLength(1);
    expect(lines(world)[0]).toContain("Events lost: 76.");
  });

  it.runIf(__GWEN_DEV__)("two engines each warn for themselves", async () => {
    const first = await openWorld();
    const second = await openWorld();
    addPairs(first, 1025);
    await first.handle.advance(1, STEP);
    expect([lines(first).length, lines(second).length]).toEqual([1, 0]);

    addPairs(second, 1025);
    await second.handle.advance(1, STEP);
    expect([lines(first).length, lines(second).length]).toEqual([1, 1]);
  });

  it.runIf(__GWEN_DEV__)("a plugin installed again warns again", async () => {
    const world = await openWorld();
    const { engine } = world.handle;
    const pairs = addPairs(world, 1025);
    await world.handle.advance(1, STEP);
    expect(lines(world)).toHaveLength(1);

    await engine.unuse(world.plugin.name);
    await engine.use(world.plugin);
    const physics = engine.inject("physics3d");
    pairs.forEach((pair, i) => addPair(physics, pair, i));
    await world.handle.advance(1, STEP);
    expect(world.errors).toEqual([]);
    expect(lines(world)).toHaveLength(2);
  });

  it("an overflow is counted in dev and prod and logged in dev only", async () => {
    const counted = await openWorld();
    const { raw, refused } = rawWorld(counted);
    addPairs(counted, 1025);
    // A raw step: the plugin has not read nor consumed the buffer.
    raw.physics3d_step(STEP);
    expect(refused()).toBe(1);

    const world = await openWorld();
    addPairs(world, 1025);
    await world.handle.advance(1, STEP);
    expect(world.errors).toEqual([]);
    expect(world.delivered.started).toBe(1024);
    expect(lines(world)).toHaveLength(__GWEN_DEV__ ? 1 : 0);
  });

  it.runIf(__GWEN_DEV__)("the Rust event limit equals MAX_EVENTS_3D at an overflow", async () => {
    const world = await openWorld();
    const { raw, refused } = rawWorld(world);
    const pairs = addPairs(world, 1025);
    raw.physics3d_step(STEP);
    expect(raw.physics3d_get_collision_event_count()).toBe(MAX_EVENTS_3D);
    expect(refused()).toBe(1);

    // Every box leaves its sensor: the step of the next frame refuses one `stopped` event.
    for (const { box } of pairs) world.physics.setBodyState(box, { position: { y: 100 } });
    await world.handle.advance(1, STEP);
    expect(lines(world)).toHaveLength(1);
    expect(lines(world)[0]).toContain("Events lost: 1.");
    // The frame consumed the events: the count of refused ones is back to 0.
    expect(refused()).toBe(0);
  });
});
