/**
 * `onAnyContact` and `onContactEnd`: real engine, real WASM, real plugins, in 2D and 3D, in the
 * dev and prod projects. Heights go up in both dimensions: `up` gives the sign of `y`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent, type GwenEngine } from "#gwen/core";
import { defineActor, defineActorPool, definePrefab, useActorPool, useEntityId } from "#gwen/actor";
import { defineScene } from "#gwen/scene";
import { defineSystem } from "#gwen/system";
import { createRealEngine, startScenes, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";
import * as p3 from "@gwenjs/physics3d";

declare const __GWEN_DEV__: boolean;

type Contact = p2.Contact2D;
type Any = (a: EntityId, b: EntityId, contact: Contact) => void;
type Kind = "fixed" | "dynamic";

/** A solid box, or a sensor, of one body. */
interface Box {
  readonly hx?: number;
  readonly offsetX?: number;
  readonly sensor?: boolean;
  readonly id?: number;
}

interface Service {
  add(id: EntityId, kind: Kind, x: number, y: number, boxes: readonly Box[], z?: number): void;
  move(id: EntityId, x: number, y: number): void;
}

type Handle = Pick<p2.BoxColliderHandle, "enabled" | "remove" | "onEnter" | "onExit">;

interface Dim {
  readonly variant: "physics2d" | "physics3d";
  readonly lib: typeof p2 | typeof p3;
  /** 1 where `y` goes up, -1 where it goes down. */
  readonly up: 1 | -1;
  install(engine: GwenEngine): Promise<Service>;
  any(fn: Any): () => void;
  end(fn: (other: EntityId) => void): void;
  fixed(): void;
  box(options?: Box): Handle;
  autoImports(): Promise<unknown[]>;
}

const shared = { maxEntities: 32, qualityPreset: "medium" } as const;

/** What the setup of a module declares as auto-imports. */
async function declaredBy(module: typeof import("@gwenjs/physics2d/module")): Promise<unknown[]> {
  const declared: unknown[] = [];
  const isKit = (value: object): value is Parameters<typeof module.default.setup>[1] =>
    "options" in value;
  const kit = new Proxy(
    { options: {} },
    {
      get: (target, key) =>
        key === "options"
          ? target.options
          : (value: unknown) => void (key === "addAutoImports" && declared.push(value)),
    },
  );
  if (!isKit(kit)) throw new Error("recording kit is missing options");
  await module.default.setup({}, kit);
  return declared.flat();
}

const dim2d: Dim = {
  variant: "physics2d",
  lib: p2,
  up: -1,
  async install(engine) {
    const config = { ...shared, gravity: { x: 0, y: 10 }, pixelsPerMeter: 1 };
    await engine.use(p2.Physics2DPlugin(config));
    const physics = engine.inject("physics2d");
    return {
      add(id, kind, x, y, boxes) {
        physics.addRigidBody(id, kind, x, y, { fixedRotation: true });
        for (const { hx = 0.5, offsetX = 0, sensor = false, id: colliderId = 0 } of boxes) {
          const options = { offsetX, isSensor: sensor, colliderId };
          physics.addBoxCollider(id, hx, 0.5, options);
        }
      },
      move(id, x, y) {
        physics.teleportBody(id, x, y);
        physics.setLinearVelocity(id, 0, 0);
      },
    };
  },
  any: (fn) => p2.onAnyContact(fn),
  end: (fn) => p2.onContactEnd(fn),
  fixed: () => void p2.useStaticBody(),
  box: ({ hx = 0.5, offsetX = 0, sensor = false } = {}) =>
    p2.useBoxCollider({ w: hx * 2, h: 1, offsetX, sensor }),
  autoImports: async () => declaredBy(await import("@gwenjs/physics2d/module")),
};

const dim3d: Dim = {
  variant: "physics3d",
  lib: p3,
  up: 1,
  async install(engine) {
    await engine.use(p3.Physics3DPlugin({ ...shared, gravity: { x: 0, y: -10, z: 0 } }));
    const physics = engine.inject("physics3d");
    return {
      add(id, kind, x, y, boxes, z = 0) {
        const initialPosition = { x, y, z };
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
  any: (fn) => p3.onAnyContact(fn),
  end: (fn) => p3.onContactEnd(fn),
  fixed: () => void p3.useStaticBody(),
  box: ({ hx = 0.5, offsetX = 0, sensor = false } = {}) =>
    p3.useBoxCollider({ w: hx * 2, h: 1, d: 1, offsetX, sensor }),
  autoImports: async () => declaredBy(await import("@gwenjs/physics3d/module")),
};

const Marker = defineComponent({
  name: "AnyContactMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});
let names = 0;

const CALLS = { onAnyContact: expect.any(Function), onContactEnd: expect.any(Function) };

/** An engine with the plugin of `dim`. The two calls are checked first: none, no test. */
async function open(dim: Dim) {
  expect(dim.lib).toMatchObject(CALLS);
  const handle = await createRealEngine({ variant: dim.variant, maxEntities: 32 });
  const { engine } = handle;
  let service: Service | undefined;
  try {
    service = await dim.install(engine);
    opened.push(handle);
  } finally {
    if (!service) await handle.dispose();
  }
  const errors: string[] = [];
  engine.hooks.hook("engine:error", (error) => void errors.push(error.code));
  /** A body of the service at height `h`. */
  const add = (kind: Kind, x: number, h: number, boxes: readonly Box[] = [{}], z = 0) => {
    const id = engine.createEntity();
    engine.addComponent(id, Marker, { v: 0 });
    service.add(id, kind, x, dim.up * h, boxes, z);
    return id;
  };
  return {
    handle,
    engine,
    service,
    errors,
    add,
    step: (frames = 3) => handle.advance(frames, 1 / 60),
    move: (id: EntityId, x: number, h: number) => service.move(id, x, dim.up * h),
    /** A fixed box at `x` and a box resting on it: one solid pair. */
    pair: (x: number) => [add("fixed", x, 0), add("dynamic", x, 0.95)] as const,
    any: (fn: Any) => engine.run(() => dim.any(fn)),
    async actor<T>(factory: (id: EntityId) => T) {
      const made: { parts: T }[] = [];
      const Actor = defineActor(Prefab, () => void made.push({ parts: factory(useEntityId()) }));
      await engine.use(Actor._plugin);
      const id = engine.run(() => Actor._plugin.spawn());
      const [first] = made;
      if (first === undefined) throw new Error("the factory did not run");
      return { id, parts: first.parts };
    },
  };
}

const key = (a: EntityId, b: EntityId): string => (a < b ? `${a}-${b}` : `${b}-${a}`);

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

const EXPIRED = { code: "PHYSICS:CONTACT_EXPIRED" };

/** An actor of two boxes side by side, tops at 0.5, that logs each end. */
const twoBoxes = (dim: Dim, log: EntityId[]) => () => {
  dim.fixed();
  const left = dim.box({ offsetX: -0.5 });
  const right = dim.box({ offsetX: 0.5 });
  dim.end((other) => void log.push(other));
  return { left, right };
};

describe.each([dim2d, dim3d])("any contact, $variant", (dim) => {
  it("starts", async () => {
    const world = await open(dim);
    const system: string[] = [];
    const scene: string[] = [];
    const ends: EntityId[] = [];
    const Probe = defineSystem(
      `AnyProbe${++names}`,
      () => void dim.any((a, b) => void system.push(key(a, b))),
    );
    await world.engine.use(Probe());
    await world.step(0);
    const name = `AnyLevel${names}`;
    const Level = defineScene(name, () => void dim.any((a, b) => void scene.push(key(a, b))));
    await startScenes(world.engine, (registry) => registry.register(Level), name);
    // A sensor pair that starts and ends: it calls neither function.
    await world.actor(() => {
      dim.fixed();
      dim.box({ sensor: true });
      dim.end((other) => void ends.push(other));
    });
    const through = world.add("dynamic", 0, 0);
    await world.step(1);
    world.move(through, 100, 0);
    await world.step();
    expect([system, scene, ends]).toEqual([[], [], []]);

    const [floor, box] = world.pair(10);
    await world.step(10);
    expect([system, scene]).toEqual([[key(floor, box)], [key(floor, box)]]);
  });

  it("normal", async () => {
    // A mover (collider id 0, not the same as no id) on a fixed box, then beside it on x and z.
    const sides = [[0, 1, 0] as const, [1, 0, 0] as const, [0, 0, 1] as const];
    for (const [dx, dh, dz] of sides.slice(0, dim.variant === "physics3d" ? 3 : 2)) {
      for (const order of ["fixed first", "mover first"]) {
        const at = `${order}, side ${dx} ${dh} ${dz}`;
        const world = await open(dim);
        const heard: { a: EntityId }[] = [];
        world.any((a, b, contact) => {
          const { self, otherCollider, normalX: x, normalY: y } = contact;
          const z = "normalZ" in contact ? Number(contact.normalZ) : 0;
          heard.push(Object.assign({ a }, { b, self, otherCollider, x, y, z }));
        });
        const fixed = () => world.add("fixed", 0, 0, [{ id: 3 }]);
        const mover = () => world.add("dynamic", 0.95 * dx, 0.95 * dh, [{}], 0.95 * dz);
        const made = order === "fixed first" ? [fixed(), mover()] : [mover(), fixed()];
        const [still, moved] = order === "fixed first" ? made : made.reverse();
        await world.step();
        expect(heard, at).toHaveLength(1);
        const toward = heard[0]?.a === moved ? 1 : -1;
        const movedIsA = { a: moved, b: still, self: 0, otherCollider: 3 };
        const stillIsA = { a: still, b: moved, self: 3, otherCollider: 0 };
        expect(heard[0], at).toMatchObject({
          ...(toward === 1 ? movedIsA : stillIsA),
          x: expect.closeTo(toward * dx),
          y: expect.closeTo(toward * dh * dim.up),
          z: expect.closeTo(toward * dz),
        });
      }
    }
  });

  it("ends", async () => {
    for (const body of ["composables", "service"]) {
      const world = await open(dim);
      const log: EntityId[] = [];
      let started = 0;
      world.any(() => void (started += 1));
      const factory =
        body === "composables"
          ? twoBoxes(dim, log)
          : (id: EntityId) => {
              const boxes = [{ offsetX: -0.5 }, { offsetX: 0.5, id: 1 }];
              world.service.add(id, "fixed", 0, 0, boxes);
              dim.end((other) => void log.push(other));
            };
      await world.actor(factory);
      const other = world.add("dynamic", 0, 0.95, [{ hx: 0.75 }]);
      await world.step();
      expect([started, log], body).toEqual([2, []]);
      // Two collider pairs with one `other`: two calls.
      world.move(other, 100, 0);
      await world.step();
      expect(log, body).toEqual([other, other]);
      world.move(other, 0, 0.95);
      await world.step();
      world.engine.destroyEntity(other);
      await world.step();
      expect(log, body).toEqual([other, other, other, other]);
    }

    const world = await open(dim);
    const log: EntityId[] = [];
    const { parts } = await world.actor(twoBoxes(dim, log));
    const other = world.add("dynamic", 0, 0.95, [{ hx: 0.75 }]);
    await world.step();
    parts.left.enabled = false;
    await world.step(1);
    expect(log).toEqual([other]);
    parts.right.remove();
    await world.step(1);
    expect(log).toEqual([other, other]);
  });

  it("actor lives", async () => {
    const world = await open(dim);
    const log: EntityId[] = [];
    const ids: EntityId[] = [];
    const Actor = defineActor(Prefab, () => {
      ids.push(useEntityId());
      dim.fixed();
      dim.box();
      dim.end((other) => void log.push(other));
    });
    await world.engine.use(Actor._plugin);
    const Pool = defineActorPool(Actor, { size: 1 });
    await world.engine.use(Pool.plugin);
    const pool = world.engine.run(() => useActorPool(Pool));
    const id = world.engine.run(() => pool.acquire());
    const other = world.add("dynamic", 0, 0.95);
    await world.step();
    pool.release(id);
    await world.step();
    expect(log).toEqual([]);
    world.move(other, 100, 0);
    expect(world.engine.run(() => pool.acquire())).toBe(id);
    await world.step();
    world.move(other, 0, 0.95);
    await world.step();
    expect(log).toEqual([]);
    world.move(other, 100, 0);
    await world.step();
    expect(log).toEqual([other]);
    expect(ids).toEqual([id]);

    // Despawned while it touches: the end of that pair finds nobody.
    world.move(other, 0, 0.95);
    await world.step();
    world.engine.destroyEntity(id);
    await world.step();
    expect(log).toEqual([other]);
  });

  it("call order", async () => {
    const world = await open(dim);
    const log: string[] = [];
    world.engine.hooks.hook("physics:collision", () => void log.push("collision"));
    world.any(() => void log.push("any"));
    await world.actor(() => {
      dim.fixed();
      const box = dim.box();
      box.onEnter(() => void log.push("enter"));
      box.onExit(() => void log.push("exit"));
      dim.end(() => void log.push("end"));
    });
    const other = world.add("dynamic", 0, 0.95);
    await world.step();
    expect(log.splice(0)).toEqual(["collision", "any", "enter"]);
    world.move(other, 100, 0);
    await world.step();
    expect(log).toEqual(["collision", "end", "exit"]);
  });

  it("reused object", async () => {
    const world = await open(dim);
    const kept: Contact[] = [];
    const inside: number[] = [];
    world.any((_a, _b, contact) => {
      kept.push(contact);
      inside.push(Math.abs(contact.normalY));
    });
    world.pair(0);
    world.pair(10);
    await world.step();
    expect(inside).toEqual([expect.closeTo(1), expect.closeTo(1)]);
    const [first, second] = kept;
    expect(second).toBe(first);
    if (first === undefined) return;
    const fields = ["self", "otherCollider", "normalX", "normalY"] as const;
    for (const field of fields) {
      if (__GWEN_DEV__) expect(thrown(() => first[field])).toMatchObject(EXPIRED);
      else expect(Object.getOwnPropertyDescriptor(first, field)).toHaveProperty("value");
    }
  });

  it("removal", async () => {
    const world = await open(dim);
    const log: string[] = [];
    const say = (who: string) => () => void log.push(who);
    let off4 = () => {};
    let done = false;
    const off1 = world.any(() => {
      log.push("1");
      if (done) return;
      done = true;
      off1();
      off4();
      dim.any(say("5"));
    });
    world.any(say("2"));
    world.any(say("3"));
    off4 = world.any(say("4"));
    world.pair(0);
    await world.step();
    expect(log.splice(0)).toEqual(["1", "2", "3"]);
    world.pair(10);
    await world.step();
    expect(log.splice(0)).toEqual(["2", "3", "5"]);

    // The end of the owner: a system that is unused, a scene that is left.
    const name = `AnyOwner${++names}`;
    const Probe = defineSystem(name, () => void dim.any(say("system")));
    const probe = Probe();
    await world.engine.use(probe);
    const Owned = defineScene(`${name}A`, () => void dim.any(say("scene")));
    const Next = defineScene(`${name}B`, () => {});
    await startScenes(
      world.engine,
      (registry) => [Owned, Next].forEach((scene) => registry.register(scene)),
      `${name}A`,
    );
    world.pair(20);
    await world.step();
    expect(log.splice(0).sort()).toEqual(["2", "3", "5", "scene", "system"]);
    await world.engine.unuse(probe.name);
    const navigator = world.engine.inject("scenes");
    await navigator.replace(`${name}B`);
    world.pair(30);
    await world.step();
    expect(log.splice(0)).toEqual(["2", "3", "5"]);

    // Each of two actors despawns the other: one hears, with both its calls.
    const two = await open(dim);
    const heard: [EntityId, number][] = [];
    const ids: EntityId[] = [];
    const rival = (offsetX: number) => (id: EntityId) => {
      dim.fixed();
      dim.box({ offsetX });
      dim.end(() => {
        heard.push([id, 1]);
        const victim = ids.find((other) => other !== id);
        if (victim !== undefined && two.engine.isAlive(victim)) two.engine.destroyEntity(victim);
      });
      dim.end(() => void heard.push([id, 2]));
    };
    ids.push((await two.actor(rival(-0.5))).id);
    ids.push((await two.actor(rival(0.5))).id);
    const other = two.add("dynamic", 0, 0.95, [{ hx: 0.75 }]);
    await two.step();
    two.move(other, 100, 0);
    await two.step();
    const [winner] = heard.map(([id]) => id);
    expect(heard).toEqual([
      [winner, 1],
      [winner, 2],
    ]);
  });

  it("throw", async () => {
    const world = await open(dim);
    const calls: string[] = [];
    let kept: Contact | undefined;
    world.any((a, b, contact) => {
      kept = contact;
      calls.push(key(a, b));
      if (calls.length === 1) throw new Error("boom");
    });
    world.pair(0);
    world.pair(10);
    await world.step();
    const name = `@gwenjs/${dim.variant}`;
    expect([world.errors, world.engine.isolated().map((target) => target.id)]).toEqual([
      ["CORE:PLUGIN_RUNTIME_ERROR"],
      [name],
    ]);
    expect(calls).toHaveLength(1);
    if (__GWEN_DEV__) expect(thrown(() => kept?.normalY)).toMatchObject(EXPIRED);
    world.engine.reenable(name);
    await world.step();
    expect(calls).toHaveLength(1);
    const [floor, box] = world.pair(20);
    await world.step();
    expect(calls.slice(1)).toEqual([key(floor, box)]);
    if (__GWEN_DEV__) expect(thrown(() => kept?.normalY)).toMatchObject(EXPIRED);
  });

  it("two engines", async () => {
    const make = async () => {
      const world = await open(dim);
      const starts: string[] = [];
      const ends: EntityId[] = [];
      world.any((a, b) => void starts.push(key(a, b)));
      await world.actor(() => {
        dim.fixed();
        dim.box();
        dim.end((other) => void ends.push(other));
      });
      const other = world.add("dynamic", 100, 0.95);
      return { world, starts, ends, other };
    };
    const near = await make();
    const far = await make();
    near.world.move(near.other, 0, 0.95);
    await near.world.step();
    await far.world.step();
    expect([near.starts.length, far.starts]).toEqual([1, []]);
    near.world.move(near.other, 100, 0);
    await near.world.step();
    await far.world.step();
    expect([near.ends, far.ends]).toEqual([[near.other], []]);

    await near.world.handle.dispose();
    far.world.move(far.other, 0, 0.95);
    await far.world.step();
    far.world.move(far.other, 100, 0);
    await far.world.step();
    expect([near.starts.length, near.ends.length, far.starts.length, far.ends]).toEqual([
      1,
      1,
      1,
      [far.other],
    ]);
  });

  it("no actor", async () => {
    const world = await open(dim);
    expect(thrown(() => world.engine.run(() => dim.end(() => {})))).toMatchObject({
      code: "CORE:OUTSIDE_ACTOR_CONTEXT",
      composable: expect.stringContaining("onAnyContact"),
    });
  });

  it("auto-imports", async () => {
    expect(dim.lib).toMatchObject(CALLS);
    const declared = await dim.autoImports();
    for (const name of Object.keys(CALLS)) {
      expect(declared).toContainEqual({ name, from: `@gwenjs/${dim.variant}` });
    }
  });
});
