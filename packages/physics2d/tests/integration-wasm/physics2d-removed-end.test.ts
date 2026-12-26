/** A removed 2D body ends its contacts once, with its own id. Real WASM, 60 Hz. */
import { afterEach, describe, expect, it } from "vitest";
import { defineActor, defineActorPool, definePrefab } from "#gwen/actor";
import { useActor, useActorPool, useTransform } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import { onContact } from "@gwenjs/physics-core";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type { DynamicBodyHandle } from "../../src/types/index";

const SENSOR = 0;
const SOLID = 1;
const Marker = defineComponent({ name: "RemovedEndMarker", schema: { v: Types.u32 } });
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

const pair = (a: EntityId, b: EntityId): string => [String(a), String(b)].sort().join("+");

function isPhysics2d(engine: object): engine is Physics2DWasmBridge {
  return "physics_remove_collider" in engine;
}

async function openWorld(gravityY = 0) {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  try {
    const { engine } = handle;
    const gravity = { x: 0, y: gravityY };
    await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
    const physics = engine.inject("physics2d");
    const starts: string[] = [];
    const ends: string[] = [];
    const exits: EntityId[] = [];
    const solidExits: EntityId[] = [];
    const errors: unknown[] = [];
    engine.hooks.hook("physics:collision", (contacts) => {
      for (const c of contacts) (c.started ? starts : ends).push(pair(c.entityA, c.entityB));
    });
    engine.hooks.hook("engine:error", (error) => void errors.push(error));
    engine.hooks.hook("physics:sensor:changed", (id, colliderId, state) => {
      if (state.isActive) return;
      if (colliderId === SENSOR) exits.push(id);
      if (colliderId === SOLID) solidExits.push(id);
    });
    const sensor = (x = 0, hw = 1): EntityId => {
      const id = engine.createEntity();
      physics.addRigidBody(id, "fixed", x, 0);
      physics.addBoxCollider(id, hw, 1, { isSensor: true, colliderId: SENSOR });
      return id;
    };
    const box = (x = 0, type: "fixed" | "dynamic" = "dynamic", y = 0): EntityId => {
      const id = engine.createEntity();
      physics.addRigidBody(id, type, x, y);
      physics.addBoxCollider(id, 0.5, 0.5, { colliderId: SOLID });
      return id;
    };
    const count = (id: EntityId, colliderId = SENSOR): number =>
      physics.getSensorState(id, colliderId).contactCount;
    const advance = (frames: number) => handle.advance(frames, 1 / 60);
    const seen = { starts, ends, exits, solidExits, errors };
    opened.push(handle);
    return { handle, engine, physics, sensor, box, count, advance, ...seen };
  } finally {
    if (!opened.includes(handle)) await handle.dispose();
  }
}

type World = Awaited<ReturnType<typeof openWorld>>;

async function spawn(world: World, name: string, x: number): Promise<EntityId> {
  const def = defineActor(name, Prefab, () => {
    useTransform().setPosition(x, 0);
    useDynamicBody({ gravityScale: 0 });
    useBoxCollider({ w: 1, h: 1 });
  });
  await world.engine.use(def._plugin);
  return world.engine.run(() => useActor(def).spawn());
}

describe("the end of contact of a removed 2D body", () => {
  it("a destroyed entity ends once", async () => {
    const [w, other] = [await openWorld(), await openWorld()];
    const [sensorId, id] = [w.sensor(), w.box()];
    const otherSensor = other.sensor();
    other.box();
    await w.advance(2);
    await other.advance(2);
    expect(w.count(sensorId)).toBe(1);
    w.engine.destroyEntity(id);
    await w.handle.advance(1, 0);
    await w.advance(3);
    await other.advance(3);
    expect(w.ends).toEqual([pair(sensorId, id)]);
    expect([w.exits, w.count(sensorId)]).toEqual([[sensorId], 0]);
    expect([other.ends, other.exits, other.count(otherSensor)]).toEqual([[], [], 1]);
  });

  it("a disabled body re-enters", async () => {
    const w = await openWorld();
    const sensorId = w.sensor();
    let body: DynamicBodyHandle | undefined;
    const def = defineActor("RemovedEndDisabled", Prefab, () => {
      useTransform().setPosition(0, 0);
      // The box with an id is the only one that touches.
      body = useDynamicBody({ gravityScale: 0, mask: [] });
    });
    await w.engine.use(def._plugin);
    const id = w.engine.run(() => useActor(def).spawn());
    const addSolid = () => w.physics.addBoxCollider(id, 0.5, 0.5, { colliderId: SOLID });
    addSolid();
    await w.advance(2);
    expect([w.count(sensorId), w.count(id, SOLID)]).toEqual([1, 1]);
    body?.disable();
    await w.advance(2);
    expect(w.ends).toEqual([pair(sensorId, id)]);
    expect([w.exits, w.solidExits, w.count(sensorId)]).toEqual([[sensorId], [id], 0]);
    body?.enable();
    addSolid();
    await w.advance(2);
    expect([w.count(sensorId), w.count(id, SOLID)]).toEqual([1, 1]);
  });

  it("a released actor ends once", async () => {
    const w = await openWorld();
    const sensorId = w.sensor();
    const def = defineActor("RemovedEndPooled", Prefab, () => {
      useTransform().setPosition(0, 0);
      useDynamicBody({ gravityScale: 0 });
      useBoxCollider({ w: 1, h: 1 });
    });
    await w.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await w.engine.use(poolDef.plugin);
    const pool = w.engine.run(() => useActorPool(poolDef));
    const id = pool.acquire();
    await w.advance(2);
    expect(w.count(sensorId)).toBe(1);
    pool.release(id);
    await w.advance(3);
    expect(w.ends).toEqual([pair(sensorId, id)]);
    // The box of the actor has collider id 0, which is `SENSOR`: its side exits once too.
    expect([w.exits, w.count(sensorId)]).toEqual([[sensorId, id], 0]);
  });

  it("a solid contact ends once", async () => {
    for (const removed of ["first", "second", "collider", "live"] as const) {
      // The box rests on the floor under gravity: one stable contact.
      const w = await openWorld(10);
      const floor = w.box(0, "fixed", 1);
      const id = w.box();
      let sides: readonly EntityId[] = [];
      w.engine.hooks.hook("physics:collision", (contacts) => {
        for (const c of contacts) if (c.started) sides = [c.entityA, c.entityB];
      });
      await w.advance(3);
      const gone = removed === "second" ? sides[1] : sides[0];
      const left = gone === floor ? id : floor;
      let survivorEnds = 0;
      w.engine.hooks.hook("physics:collision", (contacts) => {
        for (const c of contacts)
          if (!c.started && (c.entityA === left || c.entityB === left)) survivorEnds += 1;
      });
      if (removed === "collider") {
        const wasm = w.handle.bridge.engine();
        if (!isPhysics2d(wasm)) throw new Error("expected the physics2d bridge");
        wasm.physics_remove_collider(entityIndex(id), SOLID);
      } else if (removed === "live") for (const e of [floor, id]) w.physics.removeBody(e);
      else if (gone !== undefined) w.engine.destroyEntity(gone);
      await w.advance(3);
      expect([w.ends, survivorEnds]).toEqual([[pair(floor, id)], 1]);
    }
  });

  it("a reused slot keeps both ids", async () => {
    const w = await openWorld();
    const [sensorId, old] = [w.sensor(), w.box()];
    await w.advance(2);
    w.engine.destroyEntity(old);
    // The slot lives twice before the next step.
    w.engine.destroyEntity(w.box());
    const next = w.box();
    expect(entityIndex(next)).toBe(entityIndex(old));
    await w.advance(1);
    expect(w.ends).toEqual([pair(sensorId, old)]);
    expect(w.starts).toEqual([pair(sensorId, old), pair(sensorId, next)]);
    const read = w.physics.getCollisionContacts();
    expect(read.map((c) => `${c.started} ${pair(c.entityA, c.entityB)}`).sort()).toEqual([
      `false ${pair(sensorId, old)}`,
      `true ${pair(sensorId, next)}`,
    ]);
    const late = await openWorld();
    const lateSensor = late.sensor();
    const untouched = late.box(50);
    await late.advance(2);
    late.engine.destroyEntity(untouched);
    await late.advance(1);
    const second = late.box();
    expect(entityIndex(second)).toBe(entityIndex(untouched));
    // One step: an owner kept from two steps ago would still be in the map it records into.
    await late.advance(1);
    late.engine.destroyEntity(second);
    await late.advance(2);
    expect(late.ends).toEqual([pair(lateSensor, second)]);
    // The step guard disables the body: its end has no removed bit, and the hook takes the slot.
    const hooked = await openWorld();
    const edge = 9_999_998; // At the speed cap, the next step leaves the world.
    const [zone, first] = [hooked.sensor(edge), hooked.box(edge)];
    await hooked.advance(2);
    hooked.engine.hooks.hook("physics2d:body-disabled", ({ entity }) => {
      hooked.engine.destroyEntity(entity);
      hooked.box(edge);
    });
    hooked.physics.setLinearVelocity(first, 400, 0);
    await hooked.advance(1);
    const raw = hooked.physics.getCollisionContacts();
    expect(raw.map((c) => pair(c.entityA, c.entityB))).toEqual([pair(zone, first)]);
    await hooked.advance(1);
    expect(hooked.ends).toEqual([pair(zone, first)]);
  });

  it("a kill in a callback", async () => {
    const w = await openWorld();
    const [sensorId, id] = [w.sensor(), w.box()];
    w.engine.hooks.hook("physics:collision", (contacts) => {
      for (const c of contacts) if (c.started) w.engine.destroyEntity(id);
    });
    await w.advance(3);
    expect(w.ends).toEqual([pair(sensorId, id)]);
    expect([w.exits, w.count(sensorId)]).toEqual([[sensorId], 0]);
    const entered = await openWorld();
    const [zone, visitor] = [entered.sensor(), entered.box()];
    entered.engine.hooks.hook("physics:sensor:changed", (_id, colliderId, state) => {
      if (colliderId === SENSOR && state.isActive) entered.engine.destroyEntity(visitor);
    });
    await entered.advance(3);
    expect([entered.exits, entered.count(zone)]).toEqual([[zone], 0]);
    // The start was never delivered: neither is the end.
    expect([entered.starts, entered.ends]).toEqual([[], []]);
    // Killed, or only its body removed: the end is heard, and a live leaver exits too.
    for (const kill of [true, false]) {
      const left = await openWorld();
      const [area, leaver] = [left.sensor(), left.box()];
      const drop = () =>
        kill ? left.engine.destroyEntity(leaver) : left.physics.removeBody(leaver);
      left.engine.hooks.hook("physics:sensor:changed", (_id, colliderId, state) => {
        if (colliderId === SENSOR && !state.isActive) drop();
      });
      await left.advance(2);
      left.physics.setLinearVelocity(leaver, 600, 0);
      await left.advance(3);
      expect(left.ends).toEqual([pair(area, leaver)]);
      expect(left.solidExits).toEqual(kill ? [] : [leaver]);
    }
  });

  it("a dead side gets no callback", async () => {
    for (const both of [false, true]) {
      const w = await openWorld();
      const [sensorId, id] = [w.sensor(), w.box()];
      let calls = 0;
      w.engine.hooks.hook("physics:sensor:changed", (id, colliderId, state) => {
        if (id === sensorId && colliderId === SENSOR && !state.isActive) calls += 1;
      });
      w.engine.run(() => onContact(() => void (calls += 1), sensorId));
      await w.advance(2);
      expect(calls).toBe(1);
      w.engine.destroyEntity(sensorId);
      if (both) w.engine.destroyEntity(id);
      await w.advance(3);
      expect(w.ends).toEqual(both ? [] : [pair(sensorId, id)]);
      expect([calls, w.exits, w.errors]).toEqual([1, [], []]);
      expect(w.solidExits).toEqual(both ? [] : [id]);
    }
  });

  it("the last death exits", async () => {
    const w = await openWorld();
    const [sensorId, one, two] = [w.sensor(), w.box(-0.6), w.box(0.6)];
    await w.advance(2);
    w.engine.destroyEntity(one);
    await w.advance(2);
    expect(w.ends).toEqual([pair(sensorId, one)]);
    expect([w.exits, w.count(sensorId)]).toEqual([[], 1]);
    w.engine.destroyEntity(two);
    await w.advance(2);
    expect(w.ends).toEqual([pair(sensorId, one), pair(sensorId, two)]);
    expect([w.exits, w.count(sensorId)]).toEqual([[sensorId], 0]);
  });

  it("no second or unheard end", async () => {
    const w = await openWorld();
    const sensorId = w.sensor(0, 5);
    const frozen = await spawn(w, "RemovedEndFrozen", -3);
    const awake = w.box();
    const unheard = await spawn(w, "RemovedEndUnheard", 3);
    // Hooked after the plugin: dormant after the first step, before its events are read.
    let slept = false;
    w.engine.hooks.hook("engine:before-update", () => {
      slept ||= setEntityDormant(w.engine, unheard, true);
    });
    await w.advance(1);
    expect(w.starts).toEqual([pair(sensorId, frozen), pair(sensorId, awake)].sort());
    w.engine.destroyEntity(unheard);
    expect(setEntityDormant(w.engine, frozen, true)).toBe(true);
    await w.advance(2);
    w.engine.destroyEntity(frozen);
    w.engine.destroyEntity(awake);
    await w.advance(3);
    expect(w.ends).toEqual([pair(sensorId, frozen), pair(sensorId, awake)]);
  });
});
