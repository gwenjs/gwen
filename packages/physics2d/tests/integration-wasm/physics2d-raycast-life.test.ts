/**
 * When `useRaycast` casts, and when it stops. Real WASM, 60 Hz, no gravity, one world unit per
 * metre, through the public entry `@gwenjs/physics2d`. A cast is counted by its `origin` call.
 * `vitest.wasm.config.ts` runs each case twice: `__GWEN_DEV__` true, then false.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { GwenError, Types, type EntityId, type GwenPlugin } from "@gwenjs/schema";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActorPool,
  useEntityId,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { defineSystem, onUpdate } from "#gwen/system";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";

const STEP = 1 / 60;
const RIGHT = { x: 1, y: 0 };

const Marker = defineComponent({
  name: "RaycastLifeMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

const OPTIONS = { variant: "physics2d", maxEntities: 64, physicsHz: 60 } as const;

// A case opens one world or two, each on an engine of its own.
let one: RealEngineHandle;
let other: RealEngineHandle;
let unused: RealEngineHandle[] = [];

beforeEach(async () => {
  one = await createRealEngine(OPTIONS);
  other = await createRealEngine(OPTIONS);
  unused = [one, other];
});

afterEach(async () => {
  await one.dispose();
  await other.dispose();
});

/** Read through the namespace: without the functions a case fails here, not on the import. */
function rays() {
  const found = { castRay: typeof physics2d.castRay, useRaycast: typeof physics2d.useRaycast };
  expect(found).toEqual({ castRay: "function", useRaycast: "function" });
  return physics2d;
}

function install(engine: RealEngineHandle["engine"]) {
  return engine.use(
    physics2d.Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity: { x: 0, y: 0 } }),
  );
}

async function openWorld() {
  const handle = unused.shift();
  if (handle === undefined) throw new Error("a case opens two worlds at most");
  const { engine } = handle;
  await install(engine);
  const physics = engine.inject("physics2d");
  /** A fixed box of half extents (1, 1): a ray from x = 0 reaches it at `x - 1`. */
  const wall = (x: number, y = 0) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, y);
    physics.addBoxCollider(id, 1, 1);
    return id;
  };
  const step = (frames = 1) => handle.advance(frames, STEP);
  return { handle, engine, physics, wall, step };
}

/** The code of what `fn` throws, or `undefined`. */
function codeOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error instanceof GwenError ? error.code : error;
  }
  return undefined;
}

/** A ray to the right from `at`, and the number of times it asked for it. */
function watched(at: { x: number; y: number } = { x: 0, y: 0 }) {
  const casts = { count: 0 };
  const origin = () => {
    casts.count += 1;
    return at;
  };
  return { casts, options: { direction: RIGHT, origin } };
}

interface Seen {
  readonly distance: number;
  /** The distance of this frame, from where the moving target is now. */
  readonly expected: number;
  readonly normal: object;
  readonly point: object;
}

/**
 * A target that comes 0.5 closer at each step, and `look`, to call from an `onUpdate`: it records
 * what the handle in `ref` reads against where the target is now.
 */
async function movingTarget(opened?: Awaited<ReturnType<typeof openWorld>>) {
  const world = opened ?? (await openWorld());
  const target = world.engine.createEntity();
  world.physics.addRigidBody(target, "dynamic", 20, 0);
  world.physics.addBoxCollider(target, 1, 1);
  world.physics.setLinearVelocity(target, -30, 0);
  const ref: { ray?: physics2d.UseRaycastHandle } = {};
  const seen: Seen[] = [];
  const look = () => {
    const { ray } = ref;
    if (ray === undefined) return;
    const x = world.physics.getPosition(target)?.x ?? Number.NaN;
    seen.push({ distance: ray.distance, expected: x - 1, normal: ray.normal, point: ray.point });
  };
  return { ...world, ref, seen, look };
}

/** Four moving frames read this frame's distance from the same two vectors, then two without a step. */
async function expectFresh(
  world: Awaited<ReturnType<typeof movingTarget>>,
  casts: { count: number },
) {
  const { handle, engine, seen, step } = world;
  await step(4);
  expect(seen).toHaveLength(4);
  for (const frame of seen) expect(frame.distance).toBeCloseTo(frame.expected, 4);
  expect(new Set(seen.map((frame) => frame.distance)).size).toBe(4);
  expect(new Set(seen.map((frame) => frame.normal)).size).toBe(1);
  expect(new Set(seen.map((frame) => frame.point)).size).toBe(1);

  const count = casts.count;
  const last = world.ref.ray?.distance;
  await handle.advance(1, 0);
  const release = engine.time.holdSimulation();
  await step();
  expect([casts.count, world.ref.ray?.distance]).toEqual([count, last]);
  release();
  await step();
  expect(casts.count).toBe(count + 1);
  const next = seen.at(-1);
  expect(next?.distance).toBeCloseTo(next?.expected ?? Number.NaN, 4);
  expect(next?.distance).not.toBe(last);
}

describe("physics2d useRaycast life (real wasm)", () => {
  it("fresh ray in an actor", async () => {
    const { useRaycast } = rays();
    const world = await movingTarget();
    const { casts, options } = watched();
    const Watcher = defineActor("ray-watcher", prefab, () => {
      // Hooked before the ray exists: the order of the two calls does not matter.
      onUpdate(world.look);
      world.ref.ray = useRaycast(options);
    });
    await world.engine.use(Watcher._plugin);
    Watcher._plugin.spawn();
    await expectFresh(world, casts);
  });

  it("fresh ray in a system", async () => {
    const { useRaycast } = rays();
    const world = await movingTarget();
    const { casts, options } = watched();
    await world.engine.use(
      defineSystem("RayWatch", () => {
        onUpdate(world.look);
        world.ref.ray = useRaycast(options);
      })(),
    );
    await expectFresh(world, casts);
  });

  it("fresh ray in engine.run", async () => {
    const { useRaycast } = rays();
    const world = await movingTarget();
    const { casts, options } = watched();
    await world.engine.use(
      defineSystem("RayReader", () => {
        onUpdate(world.look);
      })(),
    );
    world.ref.ray = world.engine.run(() => useRaycast(options));
    await expectFresh(world, casts);
  });

  it("the end resets the ray", async () => {
    const { useRaycast } = rays();
    const { engine, wall, step } = await openWorld();
    wall(10);
    await step();

    const open = () => {
      const { casts, options } = watched();
      const ref: { ray?: physics2d.UseRaycastHandle } = {};
      return { casts, ref, use: () => void (ref.ray = useRaycast(options)) };
    };
    // With no other ray: after the last one, the listeners are as before the first.
    const listeners = () => engine.getStats().hookListeners;
    const before = listeners();
    const alone = [open(), open()];
    for (const one of alone) engine.run(() => one.use());
    await step();
    expect(alone.map(({ ref }) => ref.ray?.distance)).toEqual([9, 9]);
    for (const one of alone) one.ref.ray?.dispose();
    const asked = alone.map(({ casts }) => casts.count);
    await step();
    expect(alone.map(({ casts }) => casts.count)).toEqual(asked);
    expect(listeners()).toBe(before);

    const Holder = defineActor("ray-holder", prefab, () => {
      inActor.use();
    });
    const inActor = open();
    const inSystem = open();
    const inPlugin = open();
    const inRun = open();
    const atStop = open();
    await engine.use(Holder._plugin);
    const id = Holder._plugin.spawn();
    await engine.use(defineSystem("RaySystem", () => inSystem.use())());
    const plugin: GwenPlugin = { name: "RayPlugin", setup: () => inPlugin.use() };
    await engine.use(plugin);
    engine.run(() => inRun.use());
    engine.run(() => atStop.use());
    await step();

    const all = [inActor, inSystem, inPlugin, inRun, atStop];
    const hits = () => all.map(({ ref }) => ref.ray?.distance);
    expect(hits()).toEqual([9, 9, 9, 9, 9]);

    Holder._plugin.despawn(id);
    await engine.unuse("RaySystem");
    await engine.unuse("RayPlugin");
    inRun.ref.ray?.dispose();
    inRun.ref.ray?.dispose();
    const counts = all.map(({ casts }) => casts.count);
    await step(2);
    expect(hits()).toEqual([0, 0, 0, 0, 9]);
    expect(all.map(({ ref }) => ref.ray?.hit)).toEqual([false, false, false, false, true]);
    expect(all.map(({ casts }, at) => casts.count - (counts[at] ?? 0))).toEqual([0, 0, 0, 0, 2]);

    atStop.ref.ray?.dispose();

    const last = open();
    engine.run(() => last.use());
    await step();
    expect(last.ref.ray?.distance).toBe(9);
    await engine.stop();
    expect([last.ref.ray?.hit, last.ref.ray?.distance, last.ref.ray?.entity]).toEqual([
      false,
      0,
      undefined,
    ]);
    last.ref.ray?.dispose();
    // Nothing of a ray is left on the bus: as many listeners as a stopped engine that cast none.
    const bare = await openWorld();
    await bare.engine.stop();
    expect(listeners()).toBe(bare.engine.getStats().hookListeners);
  });

  it("pooled reuse ray", async () => {
    const { useRaycast } = rays();
    const { engine, wall, step } = await openWorld();
    wall(10);
    const second = wall(15, 30);
    type Spot = { readonly x: number; readonly y: number };
    const casts = { count: 0 };
    const rayOf: physics2d.UseRaycastHandle[] = [];
    const seen: Array<{ frame: number; distance: number; entity: EntityId | undefined }> = [];
    // Installed before the pool spawns: its `onUpdate` runs before the actor's.
    let command: (() => void) | undefined;
    let commandFrame = -1;
    await engine.use(
      defineSystem("RayCommand", () => {
        onUpdate(() => {
          if (command === undefined) return;
          commandFrame = engine.frameCount;
          command();
          command = undefined;
        });
      })(),
    );
    const Ranger = defineActor("ray-ranger", prefab, (spot: Spot) => {
      let at = spot;
      onReset((next: Spot) => {
        at = next;
      });
      const ray = useRaycast({
        direction: RIGHT,
        origin: () => {
          casts.count += 1;
          return at;
        },
      });
      rayOf.push(ray);
      onUpdate(() => {
        seen.push({ frame: engine.frameCount, distance: ray.distance, entity: ray.entity });
      });
    });
    await engine.use(Ranger._plugin);
    const poolDef = defineActorPool(Ranger, { size: 1 });
    await engine.use(poolDef.plugin);
    const pool = engine.run(() => useActorPool(poolDef));

    const id = pool.acquire({ x: 0, y: 0 });
    await step(2);
    const ray = rayOf[0];
    expect(seen.at(-1)?.distance).toBe(9);

    const release = async () => {
      pool.release(id);
      await step(2);
      seen.length = 0;
    };
    await release();
    // The release applies at the end of its frame: from then on nothing is cast.
    const released = casts.count;
    await step();
    expect([ray?.hit, casts.count]).toEqual([false, released]);
    command = () => void pool.acquire({ x: 0, y: 30 });
    await step();
    expect(seen).toEqual([{ frame: commandFrame, distance: 14, entity: second }]);
    await step();
    expect(seen.at(-1)?.distance).toBe(14);

    // Retaken while the simulation is held: nothing is cast, and the former hit is not read.
    await release();
    const resume = engine.time.holdSimulation();
    const held = casts.count;
    command = () => void pool.acquire({ x: 0, y: 0 });
    await step();
    expect([seen.length, seen[0]?.distance, casts.count]).toEqual([1, 0, held]);
    resume();
    await step();
    expect(seen.at(-1)?.distance).toBe(9);

    // Disposed before the reuse: the next life reads a miss.
    ray?.dispose();
    await release();
    const disposed = casts.count;
    command = () => void pool.acquire({ x: 0, y: 30 });
    await step(2);
    expect(seen.map((frame) => frame.distance)).toEqual([0, 0]);
    expect([ray?.hit, casts.count]).toEqual([false, disposed]);
  });

  it("two engines apart", async () => {
    const { castRay, useRaycast } = rays();
    const first = await openWorld();
    const second = await openWorld();
    const far = first.wall(10);
    const close = second.wall(5);
    // The same id in the two engines: ignoring it in one does not touch the other.
    expect(close).toBe(far);
    const open = (world: typeof first, ignore?: EntityId) =>
      world.engine.run(() => useRaycast({ direction: RIGHT, ignore }));
    const a = open(first);
    const b = open(second);
    const skipping = open(second, far);
    await first.step();
    expect([a.distance, b.distance]).toEqual([9, 0]);
    await second.step();
    await first.step();
    expect([a.distance, b.distance, skipping.hit]).toEqual([9, 4, false]);
    const cast = (world: typeof first) =>
      castRay(world.physics, { origin: { x: 0, y: 0 }, direction: RIGHT }).distance;
    expect([cast(first), cast(second)]).toEqual([9, 4]);

    await first.handle.dispose();
    await second.step();
    expect([a.hit, b.distance]).toEqual([false, 4]);

    // A cast of the disposed engine writes nothing, in `out` or in the memory.
    const from = { origin: { x: 0, y: 0 }, direction: RIGHT };
    const out = castRay(second.physics, from);
    const kept = structuredClone(out);
    const shaped = { ...from, shape: { type: "sphere", radius: 0.5 } } as const;
    expect([
      codeOf(() => castRay(first.physics, from, out)),
      codeOf(() => physics2d.castShape(first.physics, shaped, out)),
    ]).toEqual(["CORE:ENGINE_DISPOSED", "CORE:ENGINE_DISPOSED"]);
    expect(out).toEqual(kept);
  });

  it("unknown group at the call", async () => {
    const { useRaycast } = rays();
    const { engine } = await openWorld();
    const before = engine.getStats().hookListeners;
    const open = () => useRaycast({ direction: RIGHT, groups: ["nope"] });
    expect(codeOf(() => engine.run(open))).toBe("PHYSICS2D:UNKNOWN_LAYER");
    expect(engine.getStats().hookListeners).toBe(before);
  });

  it("an actor ignores itself", async () => {
    const { useRaycast } = rays();
    const { engine, physics, wall, step } = await openWorld();
    const behind = wall(10);
    const found: physics2d.UseRaycastHandle[] = [];
    const Self = defineActor("ray-self", prefab, () => {
      const self = useEntityId();
      physics.addRigidBody(self, "fixed", 3, 0);
      physics.addBoxCollider(self, 1, 1);
      found.push(useRaycast({ direction: RIGHT, ignore: self }), useRaycast({ direction: RIGHT }));
    });
    await engine.use(Self._plugin);
    const self = Self._plugin.spawn();
    await step();
    expect(found.map((ray) => [ray.entity, ray.distance])).toEqual([
      [behind, 9],
      [self, 2],
    ]);
  });

  it("options read at each cast", async () => {
    const { useRaycast } = rays();
    const { engine, wall, step } = await openWorld();
    wall(10);
    const near = wall(0, 5);
    wall(0, 8);
    const options: physics2d.RaycastOpts = { direction: RIGHT };
    const ray = engine.run(() => useRaycast(options));
    const read: number[] = [];
    const cast = async () => {
      await step();
      read.push(ray.distance);
    };
    await cast();
    options.direction = { x: 0, y: 1 };
    await cast();
    options.ignore = near;
    await cast();
    expect(read).toEqual([9, 4, 7]);
  });

  it("bad ray in a frame", async () => {
    const { useRaycast } = rays();
    const { engine, wall, step } = await openWorld();
    wall(10);
    const codes: string[] = [];
    engine.errors.on((event) => void codes.push(event.code));
    const at = { x: 0, y: 0 };
    let broken = false;
    const aimed: physics2d.RaycastOpts = { direction: RIGHT, origin: () => at };
    const thrower = () => {
      if (broken) throw new Error("no origin");
      return at;
    };
    const open = (options: physics2d.RaycastOpts) => engine.run(() => useRaycast(options));
    // The good ray comes last: the two bad ones do not skip it.
    const all = [
      open(aimed),
      open({ direction: RIGHT, origin: thrower }),
      open({ direction: RIGHT, origin: () => at }),
    ];
    await step();
    expect(all.map((ray) => ray.distance)).toEqual([9, 9, 9]);

    aimed.direction = { x: 0, y: 0 };
    broken = true;
    at.x = 1;
    await step();
    expect(all.map((ray) => [ray.hit, ray.distance])).toEqual([
      [false, 0],
      [false, 0],
      [true, 8],
    ]);
    expect(codes).toEqual(["PHYSICS2D:INVALID_QUERY", "CORE:PLUGIN_RUNTIME_ERROR"]);
  });

  it("dispose from an origin", async () => {
    const { useRaycast } = rays();
    const { engine, wall, step } = await openWorld();
    wall(10);
    const at = { x: 0, y: 0 };
    let armed = false;
    const open = (onOrigin: () => void = () => {}) => {
      const casts = { count: 0 };
      const origin = () => {
        casts.count += 1;
        if (armed) onOrigin();
        return at;
      };
      const ray = engine.run(() => useRaycast({ direction: RIGHT, origin }));
      return { ray, casts };
    };
    // `killer` ends a ray before it and one after it, `self` ends itself.
    const first = open();
    const killer = open(() => {
      first.ray.dispose();
      victim.ray.dispose();
    });
    const self: ReturnType<typeof open> = open(() => self.ray.dispose());
    const victim = open();
    const last = open();
    const all = [first, killer, self, victim, last];
    await step();
    expect(all.map(({ ray }) => ray.distance)).toEqual([9, 9, 9, 9, 9]);

    armed = true;
    at.x = 1;
    await step();
    expect(all.map(({ ray }) => [ray.hit, ray.distance])).toEqual([
      [false, 0],
      [true, 8],
      [false, 0],
      [false, 0],
      [true, 8],
    ]);
    expect(victim.casts.count).toBe(1);
  });

  it("first ray ends", async () => {
    const { useRaycast } = rays();
    for (const kind of ["system", "plugin"]) {
      const { engine, wall, step } = await openWorld();
      wall(10);
      const at = { x: 0, y: 0 };
      const held: physics2d.UseRaycastHandle[] = [];
      const open = () => void held.push(useRaycast({ direction: RIGHT, origin: () => at }));
      const plugin: GwenPlugin = { name: "FirstRay", setup: open };
      await engine.use(kind === "system" ? defineSystem("FirstRay", open)() : plugin);
      engine.run(open);
      await step();
      expect(held.map((ray) => ray.distance)).toEqual([9, 9]);

      await engine.unuse("FirstRay");
      at.x = 1;
      await step();
      expect(held.map((ray) => [ray.hit, ray.distance])).toEqual([
        [false, 0],
        [true, 8],
      ]);
    }
  });

  it("fresh ray after a physics reinstall", async () => {
    const { useRaycast } = rays();
    const first = await openWorld();
    first.wall(10);
    // No scope ends this one: it is still there when the plugin comes back.
    const old = first.engine.run(() => useRaycast({ direction: RIGHT }));
    await first.step();
    expect(old.distance).toBe(9);

    // No frame between the two: nothing ran the old ray since.
    await first.engine.unuse("@gwenjs/physics2d");
    await install(first.engine);
    const world = await movingTarget({ ...first, physics: first.engine.inject("physics2d") });
    const { casts, options } = watched();
    await world.engine.use(
      defineSystem("RayAfterReinstall", () => {
        onUpdate(world.look);
      })(),
    );
    world.ref.ray = world.engine.run(() => useRaycast(options));
    await expectFresh(world, casts);
    expect([old.hit, old.distance]).toEqual([false, 0]);
  });

  it("unused physics resets the ray", async () => {
    const { useRaycast } = rays();
    const { engine, wall, step } = await openWorld();
    wall(10);
    const { casts, options } = watched();
    const ray = engine.run(() => useRaycast(options));
    await step();
    expect(ray.distance).toBe(9);

    await engine.unuse("@gwenjs/physics2d");
    const count = casts.count;
    const listeners = engine.getStats().hookListeners;
    await step();
    expect([ray.hit, ray.distance, ray.entity]).toEqual([false, 0, undefined]);
    expect([casts.count, engine.getStats().hookListeners]).toEqual([count, listeners - 1]);
  });
});
