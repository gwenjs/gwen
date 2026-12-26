/**
 * `onContact((other, contact) => {})` in an actor: real engine, real WASM, real plugins, in 2D and
 * 3D, in the dev and prod projects. Heights go up in both dimensions: `up` gives the sign of `y`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent, type GwenEngine } from "#gwen/core";
import { defineActor, defineActorPool, definePrefab, useActorPool, useEntityId } from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";
import * as p3 from "@gwenjs/physics3d";

declare const __GWEN_DEV__: boolean;

type Contact = p2.Contact2D;
type Listener = (other: EntityId, contact: Contact) => void;
type Kind = "fixed" | "dynamic";

/** A solid box, or a sensor, of one body. */
interface Box {
  readonly hx?: number;
  readonly offsetX?: number;
  readonly sensor?: boolean;
  readonly id?: number;
}

type Handle = Pick<p2.BoxColliderHandle, "onEnter" | "onExit">;

interface Dim {
  readonly variant: "physics2d" | "physics3d";
  /** 1 where `y` goes up, -1 where it goes down. */
  readonly up: 1 | -1;
  install(engine: GwenEngine): Promise<{
    add(id: EntityId, kind: Kind, x: number, y: number, boxes: readonly Box[]): void;
    move(id: EntityId, x: number, y: number): void;
  }>;
  contact(fn: Listener): void;
  any(fn: (a: EntityId, b: EntityId, contact: Contact) => void): void;
  end(fn: (other: EntityId) => void): void;
  fixed(): void;
  box(options?: Box): Handle;
}

const shared = { maxEntities: 32, qualityPreset: "medium" } as const;

const dim2d: Dim = {
  variant: "physics2d",
  up: -1,
  async install(engine) {
    const config = { ...shared, gravity: { x: 0, y: 10 }, pixelsPerMeter: 1 };
    await engine.use(p2.Physics2DPlugin(config));
    const physics = engine.inject("physics2d");
    return {
      add(id, kind, x, y, boxes) {
        physics.addRigidBody(id, kind, x, y, { fixedRotation: true });
        for (const { hx = 0.5, offsetX = 0, sensor = false, id: colliderId = 0 } of boxes) {
          physics.addBoxCollider(id, hx, 0.5, { offsetX, isSensor: sensor, colliderId });
        }
      },
      move(id, x, y) {
        physics.teleportBody(id, x, y);
        physics.setLinearVelocity(id, 0, 0);
      },
    };
  },
  contact: (fn) => void p2.onContact(fn),
  any: (fn) => void p2.onAnyContact(fn),
  end: (fn) => p2.onContactEnd(fn),
  fixed: () => void p2.useStaticBody(),
  box: ({ hx = 0.5, offsetX = 0, sensor = false } = {}) =>
    p2.useBoxCollider({ w: hx * 2, h: 1, offsetX, sensor }),
};

const dim3d: Dim = {
  variant: "physics3d",
  up: 1,
  async install(engine) {
    await engine.use(p3.Physics3DPlugin({ ...shared, gravity: { x: 0, y: -10, z: 0 } }));
    const physics = engine.inject("physics3d");
    return {
      add(id, kind, x, y, boxes) {
        const initialPosition = { x, y, z: 0 };
        physics.createBody(id, { kind, initialPosition, fixedRotation: true });
        for (const { hx = 0.5, offsetX = 0, sensor = false, id: colliderId = 0 } of boxes) {
          const shape = { type: "box", halfX: hx, halfY: 0.5, halfZ: 0.5 } as const;
          physics.addCollider(id, { shape, offsetX, isSensor: sensor, colliderId });
        }
      },
      move(id, x, y) {
        const still = { x: 0, y: 0, z: 0 };
        physics.setBodyState(id, { position: { x, y, z: 0 }, linearVelocity: still });
      },
    };
  },
  contact: (fn) => void p3.onContact(fn),
  any: (fn) => void p3.onAnyContact(fn),
  end: (fn) => p3.onContactEnd(fn),
  fixed: () => void p3.useStaticBody(),
  box: ({ hx = 0.5, offsetX = 0, sensor = false } = {}) =>
    p3.useBoxCollider({ w: hx * 2, h: 1, d: 1, offsetX, sensor }),
};

const Marker = defineComponent({
  name: "OnContactMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

async function open(dim: Dim) {
  const handle = await createRealEngine({ variant: dim.variant, maxEntities: 32 });
  const { engine } = handle;
  let service: Awaited<ReturnType<Dim["install"]>> | undefined;
  try {
    service = await dim.install(engine);
    opened.push(handle);
  } finally {
    if (!service) await handle.dispose();
  }
  /** Gives `id` a body at height `h`. */
  const body = (id: EntityId, kind: Kind, x: number, h: number, boxes: readonly Box[] = [{}]) =>
    service.add(id, kind, x, dim.up * h, boxes);
  return {
    handle,
    engine,
    body,
    add(kind: Kind, x: number, h: number, boxes?: readonly Box[]) {
      const id = engine.createEntity();
      engine.addComponent(id, Marker, { v: 0 });
      body(id, kind, x, h, boxes);
      return id;
    },
    step: (frames = 3) => handle.advance(frames, 1 / 60),
    move: (id: EntityId, x: number, h: number) => service.move(id, x, dim.up * h),
    async actor(factory: (id: EntityId) => void) {
      const Actor = defineActor(Prefab, () => factory(useEntityId()));
      await engine.use(Actor._plugin);
      return engine.run(() => Actor._plugin.spawn());
    },
  };
}

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

/** What one call got. The fields are copied: the contact is closed after the call. */
const seen = (other: EntityId, contact: Contact) => ({
  other,
  self: contact?.self,
  otherCollider: contact?.otherCollider,
  x: contact?.normalX,
  y: contact?.normalY,
});

const toward = (other: EntityId, self: number, otherCollider: number, y: number) => ({
  other,
  self,
  otherCollider,
  x: expect.closeTo(0),
  y: expect.closeTo(y),
});

describe.each([dim2d, dim3d])("onContact, $variant", (dim) => {
  it("onContact in an actor gives the other entity, whichever side it is", async () => {
    const sides = new Set<boolean>();
    for (const order of ["actor first", "other first"]) {
      const world = await open(dim);
      const heard: EntityId[] = [];
      const firsts: EntityId[] = [];
      world.engine.run(() => dim.any((a) => void firsts.push(a)));
      // Two boxes side by side under one wide box: two collider pairs with one `other`.
      const spawn = () =>
        world.actor(() => {
          dim.fixed();
          dim.box({ offsetX: -0.5 });
          dim.box({ offsetX: 0.5 });
          dim.contact((other) => void heard.push(other));
        });
      const wide = () => world.add("dynamic", 0, 0.95, [{ hx: 0.75 }]);
      let actor: EntityId;
      let other: EntityId;
      if (order === "actor first") {
        actor = await spawn();
        await world.step(1);
        other = wide();
      } else {
        other = wide();
        await world.step(1);
        actor = await spawn();
      }
      await world.step();
      expect(heard, order).toEqual([other, other]);
      for (const first of firsts) sides.add(first === actor);
      world.move(other, 100, 0);
      await world.step();
      expect(heard, order).toEqual([other, other]);
    }
    expect(sides).toEqual(new Set([true, false]));
  });

  it("the normal points toward the actor", async () => {
    for (const order of ["floor first", "actor first"]) {
      const world = await open(dim);
      const heard: unknown[] = [];
      const floor = () => world.add("fixed", 0, 0, [{ id: 3 }]);
      const stand = () =>
        world.actor((id) => {
          world.body(id, "dynamic", 0, 0.95, [{ id: 5 }]);
          dim.contact((other, contact) => void heard.push(seen(other, contact)));
        });
      let ground: EntityId;
      if (order === "floor first") {
        ground = floor();
        await stand();
      } else {
        await stand();
        ground = floor();
      }
      await world.step();
      // Up from the floor: y < 0 in 2D, where y goes down.
      expect(heard, order).toEqual([toward(ground, 5, 3, dim.up)]);
    }
  });

  it("each side reads its own contact", async () => {
    const world = await open(dim);
    const low: unknown[] = [];
    const high: unknown[] = [];
    const any: unknown[] = [];
    world.engine.run(() => dim.any((a, b, contact) => void any.push([a, seen(b, contact)])));
    const floor = await world.actor((id) => {
      world.body(id, "fixed", 0, 0, [{ id: 3 }]);
      dim.contact((other, contact) => void low.push(seen(other, contact)));
    });
    const box = await world.actor((id) => {
      world.body(id, "dynamic", 0, 0.95, [{ id: 5 }]);
      dim.contact((other, contact) => void high.push(seen(other, contact)));
    });
    await world.step();
    expect([low, high]).toEqual([[toward(box, 3, 5, -dim.up)], [toward(floor, 5, 3, dim.up)]]);
    // `onAnyContact` runs after both sides: it still reads the contact of `a`.
    const [a] = any.flatMap((entry) => (Array.isArray(entry) ? [entry[0]] : []));
    const ofA = a === floor ? toward(box, 3, 5, -dim.up) : toward(floor, 5, 3, dim.up);
    expect(any).toEqual([[a, ofA]]);
  });

  it("a sensor pair calls onEnter and onExit, never onContact", async () => {
    const world = await open(dim);
    // A sensor of an actor that a solid box crosses, then a solid actor that a sensor crosses.
    for (const [x, sensor] of [
      [0, true],
      [10, false],
    ] as const) {
      const log: string[] = [];
      await world.actor(() => {
        dim.fixed();
        const box = dim.box({ sensor, offsetX: x });
        box.onEnter(() => void log.push("enter"));
        box.onExit(() => void log.push("exit"));
        dim.contact(() => void log.push("contact"));
      });
      const through = world.add("dynamic", x, 0, [{ sensor: !sensor }]);
      await world.step(1);
      world.move(through, 100, 0);
      await world.step();
      expect(log, `sensor actor: ${sensor}`).toEqual(["enter", "exit"]);
    }
  });

  it("onContact outside an actor throws an error that names onAnyContact", async () => {
    const world = await open(dim);
    expect(thrown(() => world.engine.run(() => dim.contact(() => {})))).toMatchObject({
      code: "CORE:OUTSIDE_ACTOR_CONTEXT",
      composable: expect.stringContaining("onAnyContact"),
    });
  });

  it("a hero that falls on an enemy gets the enemy and a normal that points up", async () => {
    const world = await open(dim);
    const heard: unknown[] = [];
    const enemy = world.add("fixed", 0, 0, [{ id: 3 }]);
    await world.actor((id) => {
      world.body(id, "dynamic", 0, 3, [{ id: 5 }]);
      dim.contact((other, contact) => void heard.push(seen(other, contact)));
    });
    await world.step(1);
    expect(heard).toEqual([]);
    await world.step(60);
    expect(heard[0]).toEqual(toward(enemy, 5, 3, dim.up));
  });

  it("a kept onContact contact is closed", async () => {
    const world = await open(dim);
    const kept: Contact[] = [];
    const inside: number[] = [];
    await world.actor(() => {
      dim.fixed();
      dim.box({ offsetX: -0.5 });
      dim.box({ offsetX: 0.5 });
      dim.contact((_other, contact) => {
        kept.push(contact);
        inside.push(Math.abs(contact?.normalY));
      });
    });
    world.add("dynamic", 0, 0.95, [{ hx: 0.75 }]);
    await world.step();
    expect(kept.map((contact) => typeof contact)).toEqual(["object", "object"]);
    expect(inside).toEqual([expect.closeTo(1), expect.closeTo(1)]);
    const [first, second] = kept;
    expect(second).toBe(first);
    if (first === undefined) return;
    for (const field of ["self", "otherCollider", "normalX", "normalY"] as const) {
      if (!__GWEN_DEV__) {
        expect(Object.getOwnPropertyDescriptor(first, field)).toHaveProperty("value");
      } else {
        expect(thrown(() => first[field])).toMatchObject({ code: "PHYSICS:CONTACT_EXPIRED" });
      }
    }
  });

  it.runIf(__GWEN_DEV__)("an expired contact names the composable that gave it", async () => {
    const world = await open(dim);
    const own: Contact[] = [];
    const any: Contact[] = [];
    world.engine.run(() => dim.any((_a, _b, contact) => void any.push(contact)));
    await world.actor(() => {
      dim.fixed();
      dim.box();
      dim.contact((_other, contact) => void own.push(contact));
    });
    world.add("dynamic", 0, 0.95);
    await world.step();
    expect([own.length, any.length]).toEqual([1, 1]);
    const fields = ["self", "otherCollider", "normalX", "normalY"] as const;
    for (const [composable, kept] of [
      ["onContact", own],
      ["onAnyContact", any],
    ] as const) {
      for (const contact of kept) {
        for (const field of fields) {
          expect(
            thrown(() => contact[field]),
            field,
          ).toMatchObject({ code: "PHYSICS:CONTACT_EXPIRED", composable });
        }
      }
    }
  });

  it("onContact follows actor and engine lives", async () => {
    const world = await open(dim);
    const log: EntityId[] = [];
    const Actor = defineActor(Prefab, () => {
      dim.fixed();
      dim.box();
      dim.contact((other) => void log.push(other));
    });
    await world.engine.use(Actor._plugin);
    const Pool = defineActorPool(Actor, { size: 1 });
    await world.engine.use(Pool.plugin);
    const pool = world.engine.run(() => useActorPool(Pool));
    const id = world.engine.run(() => pool.acquire());
    await world.step(1);
    pool.release(id);
    // The release applies at the end of a frame.
    await world.step(1);
    const other = world.add("dynamic", 0, 0.95);
    await world.step();
    expect(log).toEqual([]);
    // Its next life: acquired again, it hears the next contact.
    world.move(other, 100, 0);
    expect(world.engine.run(() => pool.acquire())).toBe(id);
    await world.step();
    world.move(other, 0, 0.95);
    await world.step();
    expect(log).toEqual([other]);
    world.move(other, 100, 0);
    await world.step();
    world.engine.destroyEntity(id);
    world.move(other, 0, 0.95);
    await world.step();
    expect(log).toEqual([other]);

    // Each of two actors despawns the other: one hears, with both its calls.
    const two = await open(dim);
    const heard: [EntityId, number][] = [];
    const ids: EntityId[] = [];
    const rival = (offsetX: number) => () => {
      const own = useEntityId();
      dim.fixed();
      dim.box({ offsetX });
      dim.contact(() => {
        heard.push([own, 1]);
        const victim = ids.find((id) => id !== own);
        if (victim !== undefined && two.engine.isAlive(victim)) two.engine.destroyEntity(victim);
      });
      dim.contact(() => void heard.push([own, 2]));
    };
    ids.push(await two.actor(rival(-0.5)));
    ids.push(await two.actor(rival(0.5)));
    two.add("dynamic", 0, 0.95, [{ hx: 0.75 }]);
    await two.step();
    const [winner] = heard.map(([id]) => id);
    expect(heard).toEqual([
      [winner, 1],
      [winner, 2],
    ]);

    // Two engines: the one that stays still hears after the other is disposed.
    const make = async () => {
      const engine = await open(dim);
      const starts: EntityId[] = [];
      await engine.actor(() => {
        dim.fixed();
        dim.box();
        dim.contact((other) => void starts.push(other));
      });
      return { engine, starts, other: engine.add("dynamic", 100, 0.95) };
    };
    const near = await make();
    const far = await make();
    near.engine.move(near.other, 0, 0.95);
    await near.engine.step();
    await far.engine.step();
    expect([near.starts, far.starts]).toEqual([[near.other], []]);
    await near.engine.handle.dispose();
    far.engine.move(far.other, 0, 0.95);
    await far.engine.step();
    expect([near.starts, far.starts]).toEqual([[near.other], [far.other]]);
  });

  it("onContact runs in its place in the call order", async () => {
    const world = await open(dim);
    const log: string[] = [];
    world.engine.hooks.hook("physics:collision", () => void log.push("collision"));
    world.engine.run(() => dim.any(() => void log.push("any")));
    const others: EntityId[] = [];
    for (const x of [0, 10]) {
      await world.actor(() => {
        dim.fixed();
        const box = dim.box({ offsetX: x });
        box.onEnter(() => void log.push("enter"));
        box.onExit(() => void log.push("exit"));
        dim.end(() => void log.push("end"));
        dim.contact(() => void log.push("contact"));
      });
    }
    await world.step(1);
    for (const x of [0, 10]) others.push(world.add("dynamic", x, 0.95));
    await world.step();
    expect(log.splice(0)).toEqual([
      "collision",
      "contact",
      "any",
      "contact",
      "any",
      "enter",
      "enter",
    ]);
    for (const [index, other] of others.entries()) world.move(other, 100 + index * 10, 0);
    await world.step();
    expect(log).toEqual(["collision", "end", "end", "exit", "exit"]);
  });
});
