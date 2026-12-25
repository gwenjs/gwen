/**
 * `rays()` of the dev service `physics2d:debug`: the live `useRaycast` rays of the 2D world as
 * their last cast saw them, on the real WASM, through the public composables. A production bundle
 * proves its absence (`packages/vite/tests/dev-strip.test.ts`).
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActor, useActorPool } from "#gwen/actor";
import { defineScene, onEnter } from "#gwen/scene";
import { defineSystem } from "#gwen/system";
import * as testing from "@gwenjs/core/testing";
import type { DebugRay2D, EntityId, GwenPlugin, PhysicsDebug2D } from "@gwenjs/schema";
import "../../src/augment";
import { useRaycast, useShapeCast, castRay, castShape } from "../../src/composables/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { RaycastOpts } from "../../src/types/index";
import { disposeWorlds, openEngine } from "../support/build-world";

const RIGHT = { x: 1, y: 0 };
const PHYSICS = "@gwenjs/physics2d";
const Prefab = definePrefab([]);

afterEach(disposeWorlds);

/** A real world at four units per metre, with no gravity: a ray reaches 400 units by default. */
async function open() {
  const { handle } = await openEngine(64);
  const { engine } = handle;
  const config = { maxEntities: 64, pixelsPerMeter: 4, gravity: { x: 0, y: 0 } };
  const install = async () => {
    await engine.use(Physics2DPlugin(config));
    return engine.inject("physics2d");
  };
  const physics = await install();
  const advance = (frames = 1) => handle.advance(frames, 1 / 60);
  /** A fixed box of half extents (1, 1) on the x axis: a ray to the right reaches it at `x - 1`. */
  const wall = (x: number) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, 0);
    physics.addBoxCollider(id, 1, 1);
    return id;
  };
  const ray = (options: RaycastOpts) => engine.run(() => useRaycast(options));
  return { handle, engine, physics, install, advance, wall, ray };
}

type World = Awaited<ReturnType<typeof open>>;

/** The list of a debug service a tool holds. Without `rays()` it is empty. */
const listOf = (service: PhysicsDebug2D | undefined): readonly DebugRay2D[] =>
  service?.rays?.() ?? [];

const listed = (world: World) => listOf(world.engine.tryInject("physics2d:debug"));

/** `value` with each number rounded, and its keys kept. */
const rounded = (value: unknown): unknown => {
  if (typeof value === "number") return Math.round(value * 1000) / 1000 + 0;
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, rounded(one)]));
};
const read = (world: World) => listed(world).map(rounded);

type Pair = readonly [number, number];
const at = ([x, y]: Pair) => ({ x, y });
const missed = (start: Pair, end: Pair) => ({ start: at(start), end: at(end) });
const hit = (start: Pair, point: Pair, normal: Pair) => ({
  start: at(start),
  end: at(point),
  hit: { point: at(point), normal: at(normal) },
});

/** A ray to the right of the wall, told apart by the x of its start: `-label`. */
const labelled = (label: number) => {
  const origin = { x: -label, y: 0 };
  return { origin, options: { direction: RIGHT, origin: () => origin } };
};
/** The labels of the listed rays, in order. */
const who = (rays: readonly DebugRay2D[]) =>
  rays.map((one) => Math.round(-one.start.x)).sort((a, b) => a - b);

describe("physics2d:debug rays", () => {
  it.runIf(__GWEN_DEV__)("a hit and a miss", async () => {
    const world = await open();
    world.wall(10);
    const from = () => ({ x: 0, y: 20 });
    world.ray({ direction: RIGHT });
    world.ray({ direction: RIGHT, origin: from, maxDist: 5 });
    world.ray({ direction: { x: 3e30, y: 4e30 }, origin: from, maxDist: 5 });
    world.ray({ direction: { x: 3e-30, y: 4e-30 }, origin: from, maxDist: 5 });
    world.ray({ direction: RIGHT, origin: from, maxDist: 0 });
    world.ray({ direction: RIGHT, origin: from });
    // Solid, and cast from inside the box.
    world.ray({ direction: RIGHT, origin: () => ({ x: 10, y: 0 }) });
    await world.advance();
    expect(read(world)).toStrictEqual([
      hit([0, 0], [9, 0], [-1, 0]),
      missed([0, 20], [5, 20]),
      missed([0, 20], [3, 24]),
      missed([0, 20], [3, 24]),
      missed([0, 20], [0, 20]),
      missed([0, 20], [400, 20]),
      hit([10, 0], [10, 0], [0, 0]),
    ]);

    const far = await open();
    far.ray({ direction: { x: 3, y: 4 }, maxDist: 1e30 });
    await far.advance();
    const ends = listed(far).map((one) => ({
      reached: "hit" in one,
      x: one.end.x / 1e30,
      y: one.end.y / 1e30,
    }));
    expect(ends.map(rounded)).toEqual([{ reached: false, x: 0.6, y: 0.8 }]);
  });

  it.runIf(__GWEN_DEV__)("the last cast", async () => {
    const world = await open();
    const near = world.wall(10);
    world.wall(20);
    const origin = { x: 0, y: 0 };
    const direction = { x: 1, y: 0 };
    let calls = 0;
    const options: RaycastOpts = {
      direction,
      origin: () => {
        calls += 1;
        return origin;
      },
    };
    const ray = world.ray(options);
    await world.advance();
    const first = [hit([0, 0], [9, 0], [-1, 0])];
    expect(read(world)).toStrictEqual(first);

    origin.x = 2;
    options.ignore = near;
    const asked = calls;
    expect([read(world), read(world)]).toStrictEqual([first, first]);
    expect([calls, ray.distance, ray.entity]).toEqual([asked, 9, near]);

    await world.advance();
    const second = [hit([2, 0], [19, 0], [-1, 0])];
    expect(read(world)).toStrictEqual(second);

    direction.x = 0;
    direction.y = 1;
    expect(read(world)).toStrictEqual(second);
    await world.advance();
    expect(read(world)).toStrictEqual([missed([2, 0], [2, 400])]);
  });

  it.runIf(__GWEN_DEV__)("what is listed", async () => {
    const world = await open();
    world.wall(10);
    const { physics, engine } = world;
    let broken = false;
    const thrower = () => {
      if (broken) throw new Error("no origin");
      return { x: -3, y: 0 };
    };
    const refused = labelled(2);
    const options: RaycastOpts = { ...refused.options };
    world.ray(labelled(1).options);
    world.ray(options);
    world.ray({ direction: RIGHT, origin: thrower });
    world.ray({
      direction: RIGHT,
      origin: () => {
        throw new Error("never");
      },
    });
    const from = { origin: { x: -4, y: 0 }, direction: RIGHT };
    const shaped = { ...from, shape: { type: "sphere", radius: 0.5 } } as const;
    engine.run(() => useShapeCast({ shape: shaped.shape, direction: RIGHT }));
    const asks = () => [
      castRay(physics, from).hit,
      castShape(physics, shaped).hit,
      physics.queryRadius(10, 0, 1).length,
      physics.queryRect(10, 0, 1, 1).length,
      physics.pointQuery(10, 0).length,
    ];
    expect(listed(world), "before a first cast").toEqual([]);

    await world.advance();
    expect(asks()).toEqual([true, true, 1, 1, 1]);
    expect(who(listed(world))).toEqual([1, 2, 3]);

    // One throws in the cast, one in its `origin`.
    options.direction = { x: 0, y: 0 };
    broken = true;
    await world.advance();
    expect(who(listed(world))).toEqual([1]);

    options.direction = RIGHT;
    broken = false;
    await world.advance();
    expect(who(listed(world))).toEqual([1, 2, 3]);
  });

  it.runIf(__GWEN_DEV__)("the end of a ray", async () => {
    const world = await open();
    world.wall(10);
    const { engine, advance } = world;
    const held = engine.tryInject("physics2d:debug");

    const disposed = world.ray(labelled(1).options);
    const armed: { end?(): void } = {};
    const second = labelled(2);
    const within = world.ray({
      direction: RIGHT,
      origin: () => {
        armed.end?.();
        return second.origin;
      },
    });
    const Holder = defineActor("DebugRayHolder", Prefab, () => {
      useRaycast(labelled(3).options);
      return {};
    });
    await engine.use(Holder._plugin);
    const holder = Holder._plugin.spawn();
    const Pooled = defineActor("DebugRayPooled", Prefab, () => {
      useRaycast(labelled(4).options);
      return {};
    });
    await engine.use(Pooled._plugin);
    const poolDef = defineActorPool(Pooled, { size: 1 });
    await engine.use(poolDef.plugin);
    const pool = engine.run(() => useActorPool(poolDef));
    const pooled = pool.acquire();
    await engine.use(defineSystem("DebugRaySystem", () => void useRaycast(labelled(5).options))());
    const plugin: GwenPlugin = {
      name: "DebugRayPlugin",
      setup: () => void useRaycast(labelled(6).options),
    };
    await engine.use(plugin);
    world.ray(labelled(7).options);
    await advance();
    expect(who(listed(world))).toEqual([1, 2, 3, 4, 5, 6, 7]);

    disposed.dispose();
    expect(who(listed(world))).toEqual([2, 3, 4, 5, 6, 7]);
    armed.end = () => within.dispose();
    await advance();
    expect(who(listed(world))).toEqual([3, 4, 5, 6, 7]);

    Holder._plugin.despawn(holder);
    await advance();
    expect(who(listed(world))).toEqual([4, 5, 6, 7]);

    pool.release(pooled);
    await advance();
    expect(who(listed(world))).toEqual([5, 6, 7]);
    pool.acquire();
    expect(who(listed(world)), "not before the next cast").toEqual([5, 6, 7]);
    await advance();
    expect(who(listed(world))).toEqual([4, 5, 6, 7]);

    await engine.unuse("DebugRaySystem");
    expect(who(listed(world))).toEqual([4, 6, 7]);
    await engine.unuse("DebugRayPlugin");
    expect(who(listed(world))).toEqual([4, 7]);

    await engine.unuse(PHYSICS);
    expect(listOf(held)).toEqual([]);
    await world.install();
    world.wall(10);
    await advance();
    expect([listOf(held), listed(world)]).toEqual([[], []]);

    world.ray(labelled(8).options);
    await advance();
    const current = engine.tryInject("physics2d:debug");
    expect(who(listOf(current))).toEqual([8]);
    await engine.stop();
    expect(listOf(current)).toEqual([]);
  });

  it.runIf(__GWEN_DEV__)("a sleeping scene", async () => {
    const world = await open();
    world.wall(10);
    const { engine, advance } = world;
    const inActor = labelled(1);
    const inScene = labelled(2);
    const outside = labelled(3);
    const Ranger = defineActor("DebugRayRanger", Prefab, () => {
      useRaycast(inActor.options);
      return {};
    });
    await engine.use(Ranger._plugin);
    const ids: EntityId[] = [];
    const Kept = defineScene(
      "Kept",
      () => {
        const rangers = useActor(Ranger);
        useRaycast(inScene.options);
        onEnter((_params, { fresh }) => {
          if (fresh) ids.push(rangers.spawn());
        });
      },
      { keepAlive: true },
    );
    const Side = defineScene("Side", () => {});
    const Menu = defineScene("Menu", () => {}, { overlay: "modal" });
    await testing.startScenes(
      engine,
      (registry) => {
        registry.register(Kept);
        registry.register(Side);
        registry.register(Menu);
      },
      "Kept",
    );
    world.ray(outside.options);
    await advance(2);
    const scenes = engine.inject("scenes");
    expect([ids.length, who(listed(world))]).toEqual([1, [1, 2, 3]]);

    await engine.run(() => scenes.push("Side"));
    expect(who(listed(world))).toEqual([3]);
    await advance(3);
    expect(who(listed(world))).toEqual([3]);
    await engine.run(() => scenes.back());
    expect(who(listed(world)), "not before the next cast").toEqual([3]);
    await advance();
    expect(who(listed(world))).toEqual([1, 2, 3]);

    // Covered: a modal overlay holds the simulation, and each ray stays listed at its last cast.
    await engine.run(() => scenes.push("Menu"));
    for (const { origin } of [inActor, inScene, outside]) origin.y = 0.5;
    await advance(3);
    const heights = () => listed(world).map((one) => one.start.y);
    expect([who(listed(world)), heights()]).toEqual([
      [1, 2, 3],
      [0, 0, 0],
    ]);
    await engine.run(() => scenes.back());
    await advance();
    expect(heights()).toEqual([0.5, 0.5, 0.5]);
  });

  it.runIf(__GWEN_DEV__)("two engines apart", async () => {
    const first = await open();
    const second = await open();
    first.wall(10);
    second.wall(5);
    const gone = first.ray({ direction: RIGHT });
    second.ray({ direction: RIGHT });
    await first.advance();
    await second.advance();
    const reached = () => [first, second].map(read);
    expect(reached()).toStrictEqual([
      [hit([0, 0], [9, 0], [-1, 0])],
      [hit([0, 0], [4, 0], [-1, 0])],
    ]);
    gone.dispose();
    expect(reached()).toStrictEqual([[], [hit([0, 0], [4, 0], [-1, 0])]]);
  });
});
