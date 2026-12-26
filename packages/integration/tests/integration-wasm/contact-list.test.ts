/**
 * The public contact list is built only for a consumer: a `physics:collision` listener, an
 * `onContact` callback, an adapter's `onContacts`, or a `getCollisionContacts` call. A spy of
 * `physics:collision` sees `[]` when there is none. Real engine, real WASM, real plugins, and one
 * hand-written adapter for `onContacts`, which neither plugin has.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent, useEngine, type GwenEngine } from "#gwen/core";
import { defineActor, definePrefab } from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import {
  createPhysicsPlugin,
  onContact,
  onSensorEnter,
  type CollisionContact,
  type PhysicsAdapter,
} from "@gwenjs/physics-core";
import * as p2 from "@gwenjs/physics2d";
import * as p3 from "@gwenjs/physics3d";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "contact-list:scripted": null;
  }
}

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

async function boot(variant: "physics2d" | "physics3d") {
  const handle = await createRealEngine({ variant, maxEntities: 32, physicsHz: 60 });
  opened.push(handle);
  return handle;
}

/** The length of the list each `physics:collision` call ends with. */
function spy(engine: GwenEngine): number[] {
  const lengths: number[] = [];
  engine.hooks.afterEach((event) => {
    if (event.name === "physics:collision") lengths.push(event.args[0].length);
  });
  return lengths;
}

/** A 2D sensor at the origin and a ball that `step` moves into it, then out, one frame each. */
async function world2d() {
  const handle = await boot("physics2d");
  const { engine } = handle;
  await engine.use(p2.Physics2DPlugin({ maxEntities: 32, gravity: { x: 0, y: 0 } }));
  const physics = engine.inject("physics2d");
  const zone = engine.createEntity();
  physics.addRigidBody(zone, "fixed", 0, 0);
  physics.addBallCollider(zone, 1, { colliderId: 1, isSensor: true });
  const ball = engine.createEntity();
  physics.addRigidBody(ball, "dynamic", 9, 0);
  physics.addBallCollider(ball, 1, { colliderId: 2 });
  let inside = false;
  const step = async () => {
    inside = !inside;
    physics.teleportBody(ball, inside ? 0 : 9, 0);
    await handle.advance(1, 1 / 60);
  };
  return { engine, step, lengths: spy(engine) };
}

/** An engine whose adapter reports one start per frame, and keeps what `onContacts` gets. */
async function scripted() {
  const handle = await boot("physics2d");
  const { engine } = handle;
  const owners = [engine.createEntity(), engine.createEntity()];
  const view = new DataView(new ArrayBuffer(16));
  view.setUint32(0, 0, true);
  view.setUint32(4, 1, true);
  view.setUint32(8, 1, true);
  view.setUint32(12, 0xffffffff, true);
  let given: ReadonlyArray<CollisionContact> | undefined;
  const adapter: PhysicsAdapter<"2d", null> = {
    dim: "2d",
    api: null,
    eventLayout: { stride: 16, idWidth: 2 },
    step() {},
    eventView: () => ({ view, count: 1 }),
    resolveEntity: (slot) => owners[slot],
    resolveSensorId: () => undefined,
    onEntityDestroy() {},
    dispose() {},
    onContacts(contacts) {
      given = contacts;
    },
  };
  const key = "contact-list:scripted";
  await engine.use(createPhysicsPlugin(key, key, () => adapter, { defaults: {} })());
  return {
    engine,
    adapter,
    lengths: spy(engine),
    given: () => given,
    step: () => handle.advance(1, 1 / 60),
  };
}

it("consumers share a kept list", async () => {
  const { engine, adapter, lengths, given, step } = await scripted();
  let hooked: CollisionContact[] = [];
  const late: CollisionContact[] = [];
  let off: (() => void) | undefined;
  // `onContact` added inside the hook hears the step of that hook.
  const unhook = engine.hooks.hook("physics:collision", (contacts) => {
    hooked = contacts;
    off ??= onContact((contact) => void late.push(contact));
  });

  await step();
  const kept = hooked;
  const copy = structuredClone(kept);
  const shared = [given() === kept, late.length, late[0] === kept[0]];
  await step();

  expect(shared).toEqual([true, 1, true]);
  expect([hooked === kept, kept]).toEqual([false, copy]);
  unhook();
  off?.();
  delete adapter.onContacts;
  await step();
  expect(lengths).toEqual([1, 1, 0]);
});

it("no list after the last leaves", async () => {
  const { engine, step, lengths } = await world2d();
  const off = engine.run(() => onContact(() => {}));
  await step();
  off();
  await step();
  const unhook = engine.hooks.hook("physics:collision", () => {});
  await step();
  unhook();
  await step();

  expect(lengths).toEqual([1, 0, 1, 0]);
});

it("only the listening engine builds", async () => {
  const listening = await world2d();
  const quiet = await world2d();
  const off = listening.engine.run(() => onContact(() => {}));
  await listening.step();
  await quiet.step();
  const both = [listening.lengths, quiet.lengths].map((lengths) => [...lengths]);
  off();
  await listening.step();

  expect(both).toEqual([[1], [0]]);
  expect(listening.lengths).toEqual([1, 0]);
});

it("serial listeners keep the engine", async () => {
  const { engine, step, lengths } = await world2d();
  const seen: unknown[] = [];
  const failure = new Promise<string>((resolve) => {
    engine.errors.on((event) => resolve(event.message));
  });
  const unhooks = [
    engine.hooks.hook("physics:collision", async () => {
      await Promise.resolve();
      seen.push("first");
    }),
    engine.hooks.hook("physics:collision", () => {
      seen.push(useEngine() === engine);
      return Promise.reject(new Error("second failed"));
    }),
    engine.hooks.hook("physics:collision", () => void seen.push("third")),
  ];

  await step();

  expect([await failure, seen]).toEqual(["second failed", ["first", true]]);
  for (const unhook of unhooks) unhook();
  await step();
  expect(lengths).toEqual([1, 0]);
});

describe("3D", () => {
  const Marker = defineComponent({
    name: "ContactListMarker",
    schema: { v: Types.u32 },
    defaults: { v: 0 },
  });
  const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

  it("3d contacts on demand", async () => {
    const handle = await boot("physics3d");
    const { engine } = handle;
    await engine.use(p3.Physics3DPlugin({ maxEntities: 32, gravity: { x: 0, y: 0, z: 0 } }));
    const physics = engine.inject("physics3d");
    const count = () => physics.getCollisionContacts().length;
    /** What `getCollisionContacts` holds inside each call: hook, sensor callback, actor. */
    const inside: [string, number][] = [];
    const Zone = defineActor(Prefab, () => {
      p3.useStaticBody();
      p3.useSphereCollider({ radius: 1, sensor: true }).onEnter(() => {
        inside.push(["actor", count()]);
      });
    });
    await engine.use(Zone._plugin);
    const zone: EntityId = engine.run(() => Zone._plugin.spawn());
    const ball = engine.createEntity();
    physics.createBody(ball, {
      kind: "dynamic",
      initialPosition: { x: 9, y: 0, z: 0 },
      colliders: [{ shape: { type: "sphere", radius: 1 }, colliderId: 0 }],
    });
    const step = async (x: number, dt = 1 / 60) => {
      const still = { x: 0, y: 0, z: 0 };
      physics.setBodyState(ball, { position: { x, y: 0, z: 0 }, linearVelocity: still });
      await handle.advance(1, dt);
    };
    const lengths = spy(engine);
    engine.hooks.beforeEach((event) => {
      if (event.name === "physics:collision") inside.push(["hook", count()]);
    });
    engine.run(() => onSensorEnter(0, () => void inside.push(["sensor", count()]), ball));

    await step(0);
    const list = physics.getCollisionContacts();
    const pair = { entityA: expect.any(BigInt), entityB: expect.any(BigInt) };
    expect([inside, list]).toEqual([
      [
        ["sensor", 0],
        ["hook", 0],
        ["actor", 1],
      ],
      [expect.objectContaining({ ...pair, started: true })],
    ]);
    expect([list[0]?.entityA, list[0]?.entityB]).toEqual(expect.arrayContaining([zone, ball]));
    expect(physics.getCollisionContacts()).toBe(list);
    expect(physics.getCollisionContacts({ max: 0 })).toEqual([]);
    expect(physics.getCollisionContacts({ max: 1 })).toEqual(list);
    // No step: the list stays.
    await handle.advance(1, 0);
    expect(physics.getCollisionContacts()).toBe(list);
    // First read after a despawn: the pair of the last step.
    await step(9);
    engine.destroyEntity(ball);
    expect(physics.getCollisionContacts()).toEqual([
      expect.objectContaining({ ...pair, started: false }),
    ]);
    expect(lengths).toEqual([0, 0]);
    await engine.stop();
    expect(physics.getCollisionContacts()).toEqual([]);
  });
});
