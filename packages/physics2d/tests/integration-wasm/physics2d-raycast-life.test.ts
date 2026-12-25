/**
 * When `useRaycast` casts, and when it stops. Real WASM, 60 Hz, no gravity, one world unit per
 * metre, through the public entry `@gwenjs/physics2d`. A cast is counted by its `origin` call.
 * `vitest.wasm.config.ts` runs each case twice: `__GWEN_DEV__` true, then false.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { Types, type EntityId, type GwenPlugin } from "@gwenjs/schema";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActorPool,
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

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

/** Read through the namespace: without the functions a case fails here, not on the import. */
function rays() {
  const found = { castRay: typeof physics2d.castRay, useRaycast: typeof physics2d.useRaycast };
  expect(found).toEqual({ castRay: "function", useRaycast: "function" });
  return physics2d;
}

async function openWorld() {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  opened.push(handle);
  const { engine } = handle;
  await engine.use(
    physics2d.Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity: { x: 0, y: 0 } }),
  );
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
async function movingTarget() {
  const world = await openWorld();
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
  const last = seen[3]?.distance;
  await handle.advance(1, 0);
  const release = engine.time.holdSimulation();
  await step();
  expect([casts.count, seen[4]?.distance, seen[5]?.distance]).toEqual([count, last, last]);
  release();
  await step();
  expect(casts.count).toBe(count + 1);
  expect(seen[6]?.distance).toBeCloseTo(seen[6]?.expected ?? Number.NaN, 4);
  expect(seen[6]?.distance).not.toBe(last);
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
      }),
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
      }),
    );
    world.ref.ray = world.engine.run(() => useRaycast(options));
    await expectFresh(world, casts);
  });

  it("the end resets the ray", async () => {
    const { useRaycast } = rays();
    const { handle, engine, wall, step } = await openWorld();
    wall(10);

    const open = () => {
      const { casts, options } = watched();
      const ref: { ray?: physics2d.UseRaycastHandle } = {};
      return { casts, ref, use: () => void (ref.ray = useRaycast(options)) };
    };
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
    await engine.use(defineSystem("RaySystem", () => inSystem.use()));
    const plugin: GwenPlugin = { name: "RayPlugin", setup: () => inPlugin.use() };
    await engine.use(plugin);
    // `dispose()` takes back everything a ray of `engine.run` put on the bus.
    const listeners = () => engine.getStats().hookListeners;
    const before = listeners();
    engine.run(() => inRun.use());
    expect(listeners()).toBeGreaterThan(before);
    inRun.ref.ray?.dispose();
    expect(listeners()).toBe(before);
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
    await handle.dispose();
    expect([last.ref.ray?.hit, last.ref.ray?.distance, last.ref.ray?.entity]).toEqual([
      false,
      0,
      undefined,
    ]);
    last.ref.ray?.dispose();
    expect(listeners()).toBe(0);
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
      }),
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
    expect(ray?.hit).toBe(false);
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
  });
});
