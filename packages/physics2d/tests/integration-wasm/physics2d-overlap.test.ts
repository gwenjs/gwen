/**
 * `useOverlap`: what it lists, when it runs, and when it empties. Real WASM, 60 Hz, no gravity,
 * one world unit per metre, through the public entry `@gwenjs/physics2d`.
 * `vitest.wasm.config.ts` runs each case twice: `__GWEN_DEV__` true, then false.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { entityIndex, GwenError, Types, type EntityId, type GwenPlugin } from "@gwenjs/schema";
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
const ORIGIN = { x: 0, y: 0 };
const BALL: physics2d.QueryShape = { type: "sphere", radius: 1 };
const origin = () => ORIGIN;
const Groups = physics2d.defineCollisions({ ground: [], wall: [] });

const Marker = defineComponent({
  name: "OverlapMarker",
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

/** Read through the namespace: without the function a case fails here, not on the import. */
function overlaps() {
  expect(typeof physics2d.useOverlap).toBe("function");
  return physics2d;
}

async function openWorld() {
  const handle = unused.shift();
  if (handle === undefined) throw new Error("a case opens two worlds at most");
  const { engine } = handle;
  await engine.use(
    physics2d.Physics2DPlugin({
      maxEntities: 64,
      pixelsPerMeter: 1,
      gravity: { x: 0, y: 0 },
      layers: { ground: 0, wall: 1 },
    }),
  );
  const physics = engine.inject("physics2d");
  /** A fixed ball. */
  const ball = (x: number, y = 0, radius = 0.5, options: physics2d.ColliderOptions = {}) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, y);
    physics.addBallCollider(id, radius, options);
    return id;
  };
  const step = (frames = 1) => handle.advance(frames, STEP);
  return { handle, engine, physics, ball, step };
}

/** A copy in one order: the order of a list is not specified. */
const sorted = (ids: readonly EntityId[] | undefined) =>
  [...(ids ?? [])].sort((a, b) => (a < b ? -1 : 1));

/** `count` and the list, read together. */
const read = (held: physics2d.UseOverlapHandle | undefined) => [
  held?.count,
  sorted(held?.entities),
];

/** The code of what `fn` throws, or `undefined`. */
function codeOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error instanceof GwenError ? error.code : error;
  }
  return undefined;
}

describe("physics2d useOverlap (real wasm)", () => {
  it("counts", async () => {
    const { useOverlap, buildTilemapPhysicsChunks } = overlaps();
    const { engine, physics, ball, step } = await openWorld();
    const shape: physics2d.QueryShape = { type: "sphere", radius: 10 };
    const open = (maxResults?: number) =>
      engine.run(() => useOverlap({ shape, origin, maxResults }));
    const all = open();
    const cut = [open(0), open(1), open(17)];
    await step();
    expect(read(all)).toEqual([0, []]);

    const inside: EntityId[] = [];
    const add = (until: number) => {
      while (inside.length < until) {
        const at = inside.length;
        inside.push(ball((at % 5) - 2, Math.floor(at / 5) - 2, 0.25));
      }
    };
    add(1);
    await step();
    expect(read(all)).toEqual([1, inside]);
    add(16);
    await step();
    expect(read(all)).toEqual([16, sorted(inside)]);
    add(17);
    await step();
    for (const held of [all, ...cut]) expect(held.count).toBe(held.entities.length);
    expect([all, ...cut].map((held) => held.count)).toEqual([16, 0, 1, 16]);
    expect(new Set(all.entities).size).toBe(16);
    for (const id of all.entities) expect(inside).toContain(id);

    // Far from the others: an entity with two colliders, and a tilemap chunk.
    const two = engine.createEntity();
    physics.addRigidBody(two, "fixed", 100, 0);
    physics.addBoxCollider(two, 1, 1, { colliderId: 1 });
    physics.addBallCollider(two, 1, { colliderId: 2 });
    const chunk = buildTilemapPhysicsChunks({
      tiles: [1],
      mapWidthTiles: 1,
      mapHeightTiles: 1,
      tileSizePx: 2,
    }).chunks[0];
    if (chunk === undefined) throw new Error("expected one chunk");
    physics.loadTilemapPhysicsChunk(chunk, 102, -1);
    const there = { x: 100, y: 0 };
    const wide = engine.run(() => useOverlap({ shape, origin: () => there }));
    await step();
    expect(read(wide)).toEqual([1, [two]]);
  });

  it("shapes", async () => {
    const { useOverlap } = overlaps();
    const { engine, ball, step } = await openWorld();
    const capsule: physics2d.QueryShape = { type: "capsule", radius: 1, height: 6 };
    const box: physics2d.QueryShape = { type: "box", w: 4, h: 2 };
    const quarter = Math.PI / 2;
    // Shape, angle, then how far it reaches along x and along y.
    const cases: ReadonlyArray<
      readonly [physics2d.QueryShape, number | undefined, number, number]
    > = [
      [box, undefined, 2, 1],
      [box, quarter, 1, 2],
      [{ type: "box", w: 2, h: 2 }, Math.PI / 4, Math.SQRT2, Math.SQRT2],
      [{ type: "sphere", radius: 3 }, undefined, 3, 3],
      [capsule, undefined, 1, 3],
      [capsule, quarter, 3, 1],
    ];
    const zones = cases.map(([shape, angle, reachX, reachY], index) => {
      const at = { x: index * 40, y: 0 };
      // A ball of radius 0.5 touches at `reach + 0.5`: two just inside, two just outside.
      const inside = [ball(at.x + reachX + 0.4, 0), ball(at.x, reachY + 0.4)];
      ball(at.x - reachX - 0.6, 0);
      ball(at.x, -reachY - 0.6);
      const turn = angle === undefined ? undefined : () => angle;
      const held = engine.run(() => useOverlap({ shape, origin: () => at, angle: turn }));
      return { held, inside };
    });
    await step();

    expect(zones.map(({ held }) => sorted(held.entities))).toEqual(
      zones.map(({ inside }) => sorted(inside)),
    );
  });

  it("filters", async () => {
    const { useOverlap, useKinematicBody, useBoxCollider } = overlaps();
    const { engine, ball, step } = await openWorld();
    const shape: physics2d.QueryShape = { type: "sphere", radius: 5 };
    const held: {
      skipping?: physics2d.UseOverlapHandle;
      plain?: physics2d.UseOverlapHandle;
    } = {};
    const Self = defineActor("overlap-self", prefab, () => {
      useKinematicBody({ initialPosition: ORIGIN });
      useBoxCollider({ w: 1, h: 1 });
      held.skipping = useOverlap({ shape, origin, ignore: useEntityId() });
      held.plain = useOverlap({ shape, origin });
    });
    await engine.use(Self._plugin);
    const self = Self._plugin.spawn();
    const wall = ball(3, 0, 0.5, { layer: "wall" });
    const ground = ball(-3, 0, 0.5, { layer: "ground" });
    const open = (groups: physics2d.CastRayOpts["groups"]) =>
      engine.run(() => useOverlap({ shape, origin, ignore: self, groups }));
    const grounds = [open("ground"), open(["ground"]), open(1)];
    const none = open(0);
    await step();

    expect(read(held.plain)).toEqual([3, sorted([self, wall, ground])]);
    expect(read(held.skipping)).toEqual([2, sorted([wall, ground])]);
    for (const zone of grounds) expect(read(zone)).toEqual([1, [ground]]);
    expect(read(none)).toEqual([0, []]);

    // A dead `ignore` skips nothing, not even the body that took its slot.
    const dead = ball(20);
    const at = { x: 20, y: 0 };
    const after = engine.run(() => useOverlap({ shape, origin: () => at, ignore: dead }));
    engine.destroyEntity(dead);
    const next = ball(20);
    expect(entityIndex(next)).toBe(entityIndex(dead));
    await step();
    expect(read(after)).toEqual([1, [next]]);
  });

  it("reused slot", async () => {
    const { useOverlap } = overlaps();
    const { engine, ball, step } = await openWorld();
    const at = new Map([
      [ball(1), 1],
      [ball(-1), -1],
    ]);
    let victim: EntityId | undefined;
    let taken: EntityId | undefined;
    const both = engine.run(() =>
      useOverlap({
        shape: { type: "sphere", radius: 3 },
        // Between the step and the query: the victim goes, another body takes its slot.
        origin: () => {
          if (victim !== undefined) {
            engine.destroyEntity(victim);
            taken = ball(at.get(victim) ?? 0);
            expect(entityIndex(taken)).toBe(entityIndex(victim));
            victim = undefined;
          }
          return ORIGIN;
        },
      }),
    );
    const cut = engine.run(() =>
      useOverlap({ shape: { type: "sphere", radius: 3 }, origin, maxResults: 1 }),
    );
    await step();
    expect(both.count).toBe(2);
    const first = cut.entities[0];
    const kept = both.entities.find((id) => id !== first);
    if (first === undefined || kept === undefined) throw new Error("expected two bodies");

    victim = first;
    await step();
    // `both` was made first: `cut` runs after the slot is reused, before the next step.
    expect(read(cut)).toEqual([1, [kept]]);
    expect(read(both)).toEqual([1, [kept]]);
    expect(taken).toBeDefined();
  });

  it("per step", async () => {
    const { useOverlap } = overlaps();
    const { handle, engine, physics, ball, step } = await openWorld();
    // It comes 1 closer at each step: the ball of radius 1 reaches it from x = 2.
    const target = engine.createEntity();
    physics.addRigidBody(target, "dynamic", 4.5, 0);
    physics.addBallCollider(target, 1);
    physics.setLinearVelocity(target, -60, 0);
    let asked = 0;
    const seen: number[] = [];
    const arrays = new Set<readonly EntityId[]>();
    const Watcher = defineActor("overlap-watcher", prefab, () => {
      // Hooked before the overlap exists: the order of the two calls does not matter.
      onUpdate(() => {
        seen.push(zone.count);
        arrays.add(zone.entities);
      });
      const zone = useOverlap({
        shape: BALL,
        origin: () => {
          asked += 1;
          return ORIGIN;
        },
      });
    });
    await engine.use(Watcher._plugin);
    Watcher._plugin.spawn();
    await step(4);
    expect(seen).toEqual([0, 0, 1, 1]);
    expect(arrays.size).toBe(1);

    // No step, no query: the last list stays.
    await handle.advance(1, 0);
    expect([asked, seen.at(-1)]).toEqual([4, 1]);
    physics.setLinearVelocity(target, 0, 0);

    const near = ball(20);
    const high = ball(20, 4, 0.5, { group: Groups.wall });
    const options: physics2d.OverlapOpts = {
      shape: BALL,
      origin: () => ({ x: 20, y: 0 }),
      groups: [Groups.ground, Groups.wall],
      maxResults: 2,
    };
    const zone = engine.run(() => useOverlap(options));
    const lists: EntityId[][] = [];
    const list = async () => {
      await step();
      lists.push(sorted(zone.entities));
    };
    await list();
    options.shape = { type: "box", w: 1, h: 8 };
    await list();
    options.angle = () => Math.PI / 2;
    await list();
    options.angle = undefined;
    options.ignore = near;
    await list();
    // `groups` and `maxResults` stay those of the call.
    options.ignore = undefined;
    options.groups = [];
    options.maxResults = 0;
    await list();
    options.origin = () => ({ x: 40, y: 0 });
    await list();
    expect(lists).toEqual([[near], sorted([near, high]), [near], [high], sorted([near, high]), []]);
  });

  it("the end", async () => {
    const { useOverlap } = overlaps();
    const { engine, ball, step } = await openWorld();
    const id = ball(0);

    const open = () => {
      const runs = { count: 0 };
      const ref: { zone?: physics2d.UseOverlapHandle } = {};
      const use = () => {
        ref.zone = useOverlap({
          shape: BALL,
          origin: () => {
            runs.count += 1;
            return ORIGIN;
          },
        });
      };
      return { runs, ref, use };
    };
    const inActor = open();
    const inSystem = open();
    const inPlugin = open();
    const inRun = open();
    const atStop = open();
    const Holder = defineActor("overlap-holder", prefab, () => {
      inActor.use();
    });
    await engine.use(Holder._plugin);
    const holder = Holder._plugin.spawn();
    await engine.use(defineSystem("OverlapSystem", () => inSystem.use())());
    const plugin: GwenPlugin = { name: "OverlapPlugin", setup: () => inPlugin.use() };
    await engine.use(plugin);
    engine.run(() => inRun.use());
    engine.run(() => atStop.use());
    await step();

    const all = [inActor, inSystem, inPlugin, inRun, atStop];
    const lists = () => all.map(({ ref }) => read(ref.zone));
    expect(lists()).toEqual(all.map(() => [1, [id]]));

    Holder._plugin.despawn(holder);
    await engine.unuse("OverlapSystem");
    await engine.unuse("OverlapPlugin");
    const kept = inRun.ref.zone?.entities;
    inRun.ref.zone?.dispose();
    inRun.ref.zone?.dispose();
    expect(kept).toEqual([]);
    const counts = all.map(({ runs }) => runs.count);
    await step(2);
    expect(lists()).toEqual([
      [0, []],
      [0, []],
      [0, []],
      [0, []],
      [1, [id]],
    ]);
    expect(all.map(({ runs }, at) => runs.count - (counts[at] ?? 0))).toEqual([0, 0, 0, 0, 2]);

    await engine.stop();
    expect(read(atStop.ref.zone)).toEqual([0, []]);

    // A pooled actor, and another engine.
    const next = await openWorld();
    const here = next.ball(0);
    const far = next.ball(10);
    type Spot = { readonly x: number; readonly y: number };
    const zones: physics2d.UseOverlapHandle[] = [];
    const Ranger = defineActor("overlap-ranger", prefab, (spot: Spot) => {
      let at = spot;
      onReset((to: Spot) => {
        at = to;
      });
      zones.push(useOverlap({ shape: BALL, origin: () => at }));
    });
    await next.engine.use(Ranger._plugin);
    const poolDef = defineActorPool(Ranger, { size: 1 });
    await next.engine.use(poolDef.plugin);
    const pool = next.engine.run(() => useActorPool(poolDef));
    const actor = pool.acquire({ x: 0, y: 0 });
    await next.step(2);
    expect(read(zones[0])).toEqual([1, [here]]);
    pool.release(actor);
    await next.step(2);
    expect(read(zones[0])).toEqual([0, []]);
    const resume = next.engine.time.holdSimulation();
    pool.acquire({ x: 10, y: 0 });
    await next.step();
    // Taken again with no step: the list of its former life is not read.
    expect(read(zones[0])).toEqual([0, []]);
    resume();
    await next.step();
    expect(read(zones[0])).toEqual([1, [far]]);
  });

  it("two engines apart", async () => {
    const { useOverlap } = overlaps();
    const first = await openWorld();
    const second = await openWorld();
    const a = first.ball(0);
    const b = second.ball(0);
    // The same id in the two engines: ignoring it in one does not touch the other.
    expect(b).toBe(a);
    const open = (world: typeof first, ignore?: EntityId) =>
      world.engine.run(() => useOverlap({ shape: BALL, origin, ignore }));
    const zones = [open(first), open(second), open(second, a)];
    await first.step();
    expect(zones.map((zone) => zone.count)).toEqual([1, 0, 0]);
    await second.step();
    expect(zones.map((zone) => zone.count)).toEqual([1, 1, 0]);
    await first.handle.dispose();
    await second.step();
    expect(zones.map((zone) => zone.count)).toEqual([0, 1, 0]);
  });

  it("bad area", async () => {
    const { useOverlap } = overlaps();
    const { engine, ball, step } = await openWorld();
    const id = ball(0);
    const codes: string[] = [];
    engine.errors.on((event) => void codes.push(event.code));
    let broken = false;
    const thrower = <T>(value: T) => {
      if (broken) throw new Error("no value");
      return value;
    };
    const good = (): physics2d.OverlapOpts => ({ shape: BALL, origin });
    const sized = good();
    const open = (options: physics2d.OverlapOpts) => engine.run(() => useOverlap(options));
    // The good overlap comes last: the bad ones do not skip it.
    const all = [
      open(sized),
      open({ ...good(), origin: () => (broken ? { x: Number.NaN, y: 0 } : ORIGIN) }),
      open({ ...good(), angle: () => (broken ? Number.NaN : 0) }),
      open({ ...good(), origin: () => thrower(ORIGIN) }),
      open({ ...good(), angle: () => thrower(0) }),
      open(good()),
    ];
    await step();
    expect(all.map((zone) => zone.count)).toEqual([1, 1, 1, 1, 1, 1]);
    const arrays = all.map((zone) => zone.entities);

    sized.shape = { type: "sphere", radius: -1 };
    broken = true;
    await step();
    // The arrays kept from before the error are emptied too.
    expect(arrays).toEqual([[], [], [], [], [], [id]]);
    expect(all.map((zone) => zone.count)).toEqual([0, 0, 0, 0, 0, 1]);
    expect(codes).toEqual([
      "PHYSICS2D:INVALID_COLLIDER",
      "PHYSICS2D:INVALID_QUERY",
      "PHYSICS2D:INVALID_QUERY",
      "CORE:PLUGIN_RUNTIME_ERROR",
      "CORE:PLUGIN_RUNTIME_ERROR",
    ]);

    sized.shape = BALL;
    broken = false;
    await step();
    expect(all.map((zone) => zone.count)).toEqual([1, 1, 1, 1, 1, 1]);

    const before = engine.getStats().hookListeners;
    const unknown = () => open({ ...good(), groups: ["nope"] });
    expect(codeOf(unknown)).toBe("PHYSICS2D:UNKNOWN_LAYER");
    expect(engine.getStats().hookListeners).toBe(before);
  });

  it("regrow", async () => {
    const { useOverlap } = overlaps();
    const { handle, engine, ball, step } = await openWorld();
    const at = { x: 0, y: 0 };
    const here = ball(0);
    const there = ball(10);
    const zone = engine.run(() => useOverlap({ shape: BALL, origin: () => at }));
    await step();
    expect(read(zone)).toEqual([1, [here]]);

    const memory = handle.bridge.getLinearMemory();
    if (memory === null) throw new Error("physics2d wasm did not export memory");
    memory.grow(1);
    at.x = 10;
    await step();
    expect(read(zone)).toEqual([1, [there]]);
  });

  it("callbacks", async () => {
    const { useOverlap, castShape, castRay } = overlaps();
    const { engine, physics, ball, step } = await openWorld();
    const near = ball(1);
    ball(4);

    const ref: { fromOrigin?: physics2d.UseOverlapHandle; fromAngle?: physics2d.UseOverlapHandle } =
      {};
    let armed = false;
    const drop = (held: physics2d.UseOverlapHandle | undefined) => {
      if (!armed) return;
      held?.dispose();
      held?.dispose();
    };
    ref.fromOrigin = engine.run(() =>
      useOverlap({
        shape: BALL,
        origin: () => {
          drop(ref.fromOrigin);
          return ORIGIN;
        },
      }),
    );
    ref.fromAngle = engine.run(() =>
      useOverlap({
        shape: BALL,
        origin,
        angle: () => {
          drop(ref.fromAngle);
          return 0;
        },
      }),
    );
    // A box that reaches the far ball, then a ray from elsewhere: the words of the query are theirs.
    const casts = () => {
      const shape: physics2d.QueryShape = { type: "box", w: 10, h: 10 };
      castShape(physics, { shape, origin: { x: 30, y: 0 }, direction: { x: 1, y: 0 } });
      castRay(physics, { origin: { x: 30, y: 0 }, direction: { x: 1, y: 0 } });
    };
    const aimed: physics2d.OverlapOpts[] = [
      {
        shape: BALL,
        origin: () => {
          casts();
          return ORIGIN;
        },
      },
      {
        shape: BALL,
        origin,
        angle: () => {
          casts();
          return 0;
        },
      },
    ];
    const casting = aimed.map((options) => engine.run(() => useOverlap(options)));
    await step();
    expect(casting.map((zone) => read(zone))).toEqual([
      [1, [near]],
      [1, [near]],
    ]);
    expect([ref.fromOrigin.count, ref.fromAngle.count]).toEqual([1, 1]);

    const kept = [ref.fromOrigin.entities, ref.fromAngle.entities];
    armed = true;
    await step();
    expect(kept).toEqual([[], []]);
    expect([read(ref.fromOrigin), read(ref.fromAngle)]).toEqual([
      [0, []],
      [0, []],
    ]);
  });

  it("start touches", async () => {
    const { useOverlap, castShape } = overlaps();
    const { engine, physics, step } = await openWorld();
    const wall = engine.createEntity();
    physics.addRigidBody(wall, "fixed", 2, 5);
    physics.addBoxCollider(wall, 1, 1);
    await step();

    // The ball of radius 1 touches the face at x = 1, then overlaps the box.
    const spots = [
      { x: 0, y: 5 },
      { x: 1.5, y: 5 },
    ];
    const zones = spots.map((at) =>
      engine.run(() => useOverlap({ shape: BALL, origin: () => at })),
    );
    await step();
    const swept = spots.map((at) =>
      castShape(physics, { shape: BALL, origin: at, direction: { x: -1, y: 0 } }),
    );
    expect(swept.map((hit) => [hit.entity, hit.distance])).toEqual([
      [wall, 0],
      [wall, 0],
    ]);
    expect(zones.map((zone) => read(zone))).toEqual([
      [1, [wall]],
      [1, [wall]],
    ]);
  });
});
