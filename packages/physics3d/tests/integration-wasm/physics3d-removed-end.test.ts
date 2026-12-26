/** A removed 3D body or collider ends its contacts once, with its own id. Real WASM, 60 Hz. */
import { afterEach, describe, expect, it } from "vitest";
import { defineActor, defineActorPool, definePrefab, useActor, useActorPool } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import { onContact } from "@gwenjs/physics-core";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { DynamicBodyHandle } from "../../src/types/bodies";

const SENSOR = 0;
const SOLID = 1;
const Marker = defineComponent({ name: "RemovedEndMarker3d", schema: { v: Types.u32 } });
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
const at = (x = 0, y = 0) => ({ x, y, z: 0 });
const box = (halfX: number, halfY = halfX) => ({ type: "box" as const, halfX, halfY, halfZ: 1 });

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

const pair = (a: EntityId, b: EntityId): string => [String(a), String(b)].sort().join("+");

async function openWorld(gravityY = 0) {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
  try {
    const { engine } = handle;
    await engine.use(Physics3DPlugin({ gravity: at(0, gravityY), maxEntities: 64 }));
    const physics = engine.inject("physics3d");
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
      physics.createBody(id, { kind: "fixed", initialPosition: at(x) });
      physics.addCollider(id, { shape: box(hw, 1), isSensor: true, colliderId: SENSOR });
      return id;
    };
    const body = (x = 0, kind: "fixed" | "dynamic" = "dynamic", y = 0): EntityId => {
      const id = engine.createEntity();
      const colliders = [{ shape: box(0.5), colliderId: SOLID }];
      physics.createBody(id, { kind, initialPosition: at(x, y), colliders });
      return id;
    };
    const count = (id: EntityId, colliderId = SENSOR): number =>
      physics.getSensorState(id, colliderId).contactCount;
    const advance = (frames: number) => handle.advance(frames, 1 / 60);
    const seen = { starts, ends, exits, solidExits, errors };
    opened.push(handle);
    return { handle, engine, physics, sensor, body, count, advance, ...seen };
  } finally {
    if (!opened.includes(handle)) await handle.dispose();
  }
}

/** An actor whose box is its only collider. */
function actor(name: string, x = 0) {
  return defineActor(name, Prefab, () => {
    useDynamicBody({ gravityScale: 0, initialPosition: at(x) });
    useBoxCollider({ w: 1, h: 1 });
  });
}

describe("the end of contact of a removed 3D body", () => {
  it("a destroyed entity ends once", async () => {
    const [w, other] = [await openWorld(), await openWorld()];
    const [sensorId, id, otherSensor] = [w.sensor(), w.body(), other.sensor()];
    other.body();
    await w.advance(2);
    await other.advance(2);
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
    let handle: DynamicBodyHandle | undefined;
    const def = defineActor("RemovedEndDisabled3d", Prefab, () => {
      handle = useDynamicBody({ gravityScale: 0, initialPosition: at() });
    });
    await w.engine.use(def._plugin);
    const id = w.engine.run(() => useActor(def).spawn());
    const addSolid = () => w.physics.addCollider(id, { shape: box(0.5), colliderId: SOLID });
    addSolid();
    await w.advance(2);
    expect(w.count(sensorId)).toBe(1);
    handle?.disable();
    await w.advance(2);
    expect(w.ends).toEqual([pair(sensorId, id)]);
    expect([w.exits, w.solidExits, w.count(sensorId)]).toEqual([[sensorId], [id], 0]);
    handle?.enable();
    addSolid();
    await w.advance(2);
    expect(w.count(sensorId)).toBe(1);
  });

  it("a released actor ends once", async () => {
    const w = await openWorld();
    const sensorId = w.sensor();
    const def = actor("RemovedEndPooled3d");
    await w.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 2 });
    await w.engine.use(poolDef.plugin);
    const pool = w.engine.run(() => useActorPool(poolDef));
    const ends: string[] = [];
    // Released, then released and destroyed before the step.
    for (const destroyed of [false, true]) {
      const id = pool.acquire();
      await w.advance(2);
      expect(w.count(sensorId)).toBe(1);
      pool.release(id);
      if (destroyed) w.engine.destroyEntity(id);
      await w.advance(3);
      ends.push(pair(sensorId, id));
      expect([w.ends, w.count(sensorId)]).toEqual([ends, 0]);
    }
  });

  it("a solid contact ends once", async () => {
    for (const removed of ["first", "second", "collider", "live"] as const) {
      // The box rests on the floor under gravity: one stable contact.
      const w = await openWorld(-10);
      const floor = w.body(0, "fixed", -1);
      const id = w.body();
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
      if (removed === "collider") w.physics.removeCollider(id, SOLID);
      else if (removed === "live") for (const e of [floor, id]) w.physics.removeBody(e);
      else if (gone !== undefined) w.engine.destroyEntity(gone);
      await w.advance(3);
      expect([w.ends, survivorEnds]).toEqual([[pair(floor, id)], 1]);
    }
  });

  it("a reused slot keeps both ids", async () => {
    const w = await openWorld();
    const [sensorId, old] = [w.sensor(), w.body()];
    await w.advance(2);
    w.engine.destroyEntity(old);
    // The slot lives twice before the next step.
    w.engine.destroyEntity(w.body());
    const next = w.body();
    expect(entityIndex(next)).toBe(entityIndex(old));
    await w.advance(1);
    expect(w.ends).toEqual([pair(sensorId, old)]);
    expect(w.starts).toEqual([pair(sensorId, old), pair(sensorId, next)]);
    expect(w.count(sensorId)).toBe(1);
    const late = await openWorld();
    const [lateSensor, untouched] = [late.sensor(), late.body(50)];
    await late.advance(2);
    late.engine.destroyEntity(untouched);
    await late.advance(1);
    const second = late.body();
    // One step: an owner kept from two steps ago would still be in the map it records into.
    await late.advance(1);
    late.engine.destroyEntity(second);
    await late.advance(2);
    expect(late.ends).toEqual([pair(lateSensor, second)]);
    // The step guard disables the body: its end has no removed bit, and the hook takes the slot.
    const hooked = await openWorld();
    const edge = 9_999_998; // At the speed cap, the next step leaves the world.
    const [zone, first] = [hooked.sensor(edge), hooked.body(edge)];
    await hooked.advance(2);
    hooked.engine.hooks.hook("physics3d:body-disabled", ({ entity }) => {
      hooked.engine.destroyEntity(entity);
      hooked.body(edge);
    });
    hooked.physics.setLinearVelocity(first, at(400));
    await hooked.advance(2);
    expect(hooked.ends).toEqual([pair(zone, first)]);
    // A manual step rotates the owners too.
    const manual = await openWorld();
    const [area, gone] = [manual.sensor(), manual.body()];
    await manual.advance(2);
    manual.engine.destroyEntity(gone);
    manual.physics.step(1 / 60);
    const heir = manual.body();
    manual.physics.step(1 / 60);
    manual.engine.destroyEntity(heir);
    await manual.advance(2);
    expect(manual.ends).toEqual([pair(area, heir)]);
  });

  it("a kill in a callback", async () => {
    const w = await openWorld();
    const [sensorId, id] = [w.sensor(), w.body()];
    w.engine.hooks.hook("physics:collision", (contacts) => {
      for (const c of contacts) if (c.started) w.engine.destroyEntity(id);
    });
    await w.advance(3);
    expect(w.ends).toEqual([pair(sensorId, id)]);
    expect([w.exits, w.count(sensorId)]).toEqual([[sensorId], 0]);
    const entered = await openWorld();
    const [zone, visitor] = [entered.sensor(), entered.body()];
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
      const [area, leaver] = [left.sensor(), left.body()];
      const drop = () =>
        kill ? left.engine.destroyEntity(leaver) : left.physics.removeBody(leaver);
      left.engine.hooks.hook("physics:sensor:changed", (_id, colliderId, state) => {
        if (colliderId === SENSOR && !state.isActive) drop();
      });
      await left.advance(2);
      left.physics.setLinearVelocity(leaver, at(400));
      await left.advance(3);
      expect(left.ends).toEqual([pair(area, leaver)]);
      expect(left.solidExits).toEqual(kill ? [] : [leaver]);
    }
  });

  it("a dead side gets no callback", async () => {
    for (const both of [false, true]) {
      const w = await openWorld();
      const [sensorId, id] = [w.sensor(), w.body()];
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
    const [sensorId, one, two] = [w.sensor(), w.body(-0.6), w.body(0.6)];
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
    const spawn = async (x: number): Promise<EntityId> => {
      const def = actor(`RemovedEndAt${x}`, x);
      await w.engine.use(def._plugin);
      return w.engine.run(() => useActor(def).spawn());
    };
    const [sensorId, frozen, awake, unheard] = [
      w.sensor(0, 5),
      await spawn(-3),
      w.body(),
      await spawn(3),
    ];
    // Hooked after the plugin: dormant after the first step, before its events are read.
    let slept = false;
    w.engine.hooks.hook("engine:before-update", () => {
      slept ||= setEntityDormant(w.engine, unheard, true);
    });
    await w.advance(1);
    expect([...w.starts].sort()).toEqual([pair(sensorId, frozen), pair(sensorId, awake)].sort());
    w.engine.destroyEntity(unheard);
    expect(setEntityDormant(w.engine, frozen, true)).toBe(true);
    await w.advance(2);
    w.engine.destroyEntity(frozen);
    w.engine.destroyEntity(awake);
    await w.advance(3);
    expect(w.ends).toEqual([pair(sensorId, frozen), pair(sensorId, awake)]);
  });

  it("a compound body ends each collider", async () => {
    const w = await openWorld();
    const sensorId = w.sensor();
    const id = w.engine.createEntity();
    w.physics.createBody(id, { gravityScale: 0 });
    const part = { type: "box" as const, halfX: 0.2, halfY: 0.2, halfZ: 0.2 };
    w.physics.addCompoundCollider(id, { shapes: [part, { ...part, offsetX: 0.5 }] });
    await w.advance(2);
    expect(w.count(sensorId)).toBe(2);
    w.engine.destroyEntity(id);
    await w.advance(3);
    expect(w.ends).toEqual([pair(sensorId, id), pair(sensorId, id)]);
    expect([w.exits, w.count(sensorId)]).toEqual([[sensorId], 0]);
  });

  it("a replaced collider ends once", async () => {
    // A flat quad through the sensor.
    const vertices = new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]);
    const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
    const shape = { type: "mesh" as const, vertices, indices };
    const touching = async () => {
      const w = await openWorld();
      const sensorId = w.sensor();
      const id = w.engine.createEntity();
      const colliders = [{ shape, colliderId: SOLID }];
      const create = () => w.physics.createBody(id, { gravityScale: 0, colliders });
      create();
      return { w, sensorId, id, create, heard: pair(sensorId, id) };
    };
    for (const replaced of ["body", "mesh"] as const) {
      const { w, sensorId, id, create, heard } = await touching();
      await w.advance(2);
      if (replaced === "body") create();
      else w.physics.rebuildMeshCollider(id, SOLID, vertices, indices);
      await w.advance(2);
      expect([w.starts, w.ends, w.count(sensorId)]).toEqual([[heard, heard], [heard], 1]);
    }
    // Replaced after the step, before its start is read: that start is unheard, so is its end.
    const { w, sensorId, create, heard } = await touching();
    let swapped = false;
    w.engine.hooks.hook("engine:before-update", () => {
      if (!swapped) create();
      swapped = true;
    });
    await w.advance(3);
    expect([w.starts, w.ends, w.count(sensorId)]).toEqual([[heard], [], 1]);
  });
});
