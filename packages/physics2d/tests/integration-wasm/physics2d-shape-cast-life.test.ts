/**
 * `useShapeCast`: when it casts, what it reads, and when it stops. Real WASM, 60 Hz, no gravity,
 * one world unit per metre, through the public entry `@gwenjs/physics2d`.
 * `vitest.wasm.config.ts` runs each case twice: `__GWEN_DEV__` true, then false.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { GwenError, Types, type EntityId, type GwenPlugin } from "@gwenjs/schema";
import { defineActor, defineActorPool, definePrefab, onReset, useActorPool } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { defineSystem, onUpdate } from "#gwen/system";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";

const STEP = 1 / 60;
const RIGHT = { x: 1, y: 0 };
const UP_Y = { x: 0, y: 1 };
const BALL: physics2d.QueryShape = { type: "sphere", radius: 1 };
const Groups = physics2d.defineCollisions({ ground: [], wall: [] });

const Marker = defineComponent({
  name: "ShapeCastLifeMarker",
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
function shapes() {
  const found = {
    castShape: typeof physics2d.castShape,
    useShapeCast: typeof physics2d.useShapeCast,
  };
  expect(found).toEqual({ castShape: "function", useShapeCast: "function" });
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
    }),
  );
  const physics = engine.inject("physics2d");
  /** A fixed box of half extents (1, 1): the ball of radius 1 reaches it from x = 0 at `x - 2`. */
  const wall = (x: number, y = 0, options: physics2d.ColliderOptions = {}) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, y);
    physics.addBoxCollider(id, 1, 1, options);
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

/** To 3 decimals: the answer is `f32`. */
const round = (value: number | undefined) =>
  value === undefined ? undefined : Math.round(value * 1000) / 1000 + 0;

/** A ball swept to the right from `at`, and the number of times it asked for it. */
function watched(at: { x: number; y: number } = { x: 0, y: 0 }) {
  const casts = { count: 0 };
  const origin = () => {
    casts.count += 1;
    return at;
  };
  return { casts, options: { shape: BALL, direction: RIGHT, origin } };
}

describe("physics2d useShapeCast life (real wasm)", () => {
  it("each update reads this step", async () => {
    const { useShapeCast } = shapes();
    const { handle, engine, physics, step } = await openWorld();
    // It comes 0.5 closer at each step.
    const target = engine.createEntity();
    physics.addRigidBody(target, "dynamic", 20, 0);
    physics.addBoxCollider(target, 1, 1);
    physics.setLinearVelocity(target, -30, 0);

    interface Seen {
      readonly distance: number;
      readonly expected: number;
      readonly normal: object;
      readonly point: object;
    }
    const sweep = () => {
      const { casts, options } = watched();
      const ref: { step?: physics2d.UseShapeCastHandle } = {};
      const seen: Seen[] = [];
      const use = () => void (ref.step = useShapeCast(options));
      const look = () => {
        const held = ref.step;
        if (held === undefined) return;
        const x = physics.getPosition(target)?.x ?? Number.NaN;
        seen.push({
          distance: held.distance,
          expected: x - 2,
          normal: held.normal,
          point: held.point,
        });
      };
      return { casts, ref, seen, use, look };
    };
    const inActor = sweep();
    const inSystem = sweep();
    const inRun = sweep();
    const Watcher = defineActor("sweep-watcher", prefab, () => {
      // Hooked before the sweep exists: the order of the two calls does not matter.
      onUpdate(inActor.look);
      inActor.use();
    });
    await engine.use(Watcher._plugin);
    Watcher._plugin.spawn();
    await engine.use(
      defineSystem("SweepWatch", () => {
        onUpdate(inSystem.look);
        inSystem.use();
      })(),
    );
    await engine.use(
      defineSystem("SweepReader", () => {
        onUpdate(inRun.look);
      })(),
    );
    engine.run(() => inRun.use());

    await step(4);
    const all = [inActor, inSystem, inRun];
    for (const { seen } of all) {
      expect(seen).toHaveLength(4);
      for (const frame of seen) expect(frame.distance).toBeCloseTo(frame.expected, 3);
      expect(new Set(seen.map((frame) => frame.distance)).size).toBe(4);
      expect(new Set(seen.map((frame) => frame.normal)).size).toBe(1);
      expect(new Set(seen.map((frame) => frame.point)).size).toBe(1);
    }

    // No step, no cast: the last answer stays.
    const counts = all.map(({ casts }) => casts.count);
    const last = all.map(({ ref }) => ref.step?.distance);
    await handle.advance(1, 0);
    const release = engine.time.holdSimulation();
    await step();
    expect(all.map(({ casts }) => casts.count)).toEqual(counts);
    expect(all.map(({ ref }) => ref.step?.distance)).toEqual(last);
    release();
    await step();
    expect(all.map(({ casts }) => casts.count)).toEqual(counts.map((count) => count + 1));
    for (const { seen } of all) {
      const next = seen.at(-1);
      expect(next?.distance).toBeCloseTo(next?.expected ?? Number.NaN, 3);
    }
  });

  it("the end resets the sweep", async () => {
    const { useShapeCast } = shapes();
    const { engine, wall, step } = await openWorld();
    wall(10);
    await step();

    const open = (onOrigin?: () => void, onAngle?: () => void) => {
      const casts = { count: 0 };
      const ref: { step?: physics2d.UseShapeCastHandle } = {};
      const options: physics2d.ShapeCastOpts = {
        shape: BALL,
        direction: RIGHT,
        origin: () => {
          casts.count += 1;
          onOrigin?.();
          return { x: 0, y: 0 };
        },
        angle: () => {
          onAngle?.();
          return 0;
        },
      };
      return { casts, ref, use: () => void (ref.step = useShapeCast(options)) };
    };
    // With no other sweep: after the last one, the listeners are as before the first.
    const listeners = () => engine.getStats().hookListeners;
    const before = listeners();
    let armed = false;
    const twice = (held: () => physics2d.UseShapeCastHandle | undefined) => () => {
      if (!armed) return;
      held()?.dispose();
      held()?.dispose();
    };
    const fromOrigin: ReturnType<typeof open> = open(twice(() => fromOrigin.ref.step));
    const fromAngle: ReturnType<typeof open> = open(
      undefined,
      twice(() => fromAngle.ref.step),
    );
    const own = [fromOrigin, fromAngle];
    for (const each of own) engine.run(() => each.use());
    await step();
    expect(own.map(({ ref }) => round(ref.step?.distance))).toEqual([8, 8]);
    armed = true;
    await step();
    expect(own.map(({ ref }) => [ref.step?.hit, ref.step?.distance])).toEqual([
      [false, 0],
      [false, 0],
    ]);
    expect(listeners()).toBe(before);

    const inActor = open();
    const inSystem = open();
    const inPlugin = open();
    const inRun = open();
    const atStop = open();
    const Holder = defineActor("sweep-holder", prefab, () => {
      inActor.use();
    });
    await engine.use(Holder._plugin);
    const id = Holder._plugin.spawn();
    await engine.use(defineSystem("SweepSystem", () => inSystem.use())());
    const plugin: GwenPlugin = { name: "SweepPlugin", setup: () => inPlugin.use() };
    await engine.use(plugin);
    engine.run(() => inRun.use());
    engine.run(() => atStop.use());
    await step();

    const all = [inActor, inSystem, inPlugin, inRun, atStop];
    const hits = () => all.map(({ ref }) => round(ref.step?.distance));
    expect(hits()).toEqual([8, 8, 8, 8, 8]);

    Holder._plugin.despawn(id);
    await engine.unuse("SweepSystem");
    await engine.unuse("SweepPlugin");
    inRun.ref.step?.dispose();
    inRun.ref.step?.dispose();
    const counts = all.map(({ casts }) => casts.count);
    await step(2);
    expect(hits()).toEqual([0, 0, 0, 0, 8]);
    expect(all.map(({ ref }) => ref.step?.hit)).toEqual([false, false, false, false, true]);
    expect(all.map(({ casts }, at) => casts.count - (counts[at] ?? 0))).toEqual([0, 0, 0, 0, 2]);

    await engine.stop();
    const held = atStop.ref.step;
    expect([held?.hit, held?.distance, held?.entity]).toEqual([false, 0, undefined]);
    held?.dispose();
    // Nothing of a sweep is left on the bus: as many listeners as a stopped engine that cast none.
    const bare = await openWorld();
    await bare.engine.stop();
    expect(listeners()).toBe(bare.engine.getStats().hookListeners);
  });

  it("pooled reuse sweep", async () => {
    const { useShapeCast } = shapes();
    const { engine, wall, step } = await openWorld();
    wall(10);
    const second = wall(15, 30);
    type Spot = { readonly x: number; readonly y: number };
    const casts = { count: 0 };
    const sweeps: physics2d.UseShapeCastHandle[] = [];
    const seen: Array<{ distance: number | undefined; entity: EntityId | undefined }> = [];
    // Installed before the pool spawns: its `onUpdate` runs before the actor's.
    let command: (() => void) | undefined;
    await engine.use(
      defineSystem("SweepCommand", () => {
        onUpdate(() => {
          command?.();
          command = undefined;
        });
      })(),
    );
    const Ranger = defineActor("sweep-ranger", prefab, (spot: Spot) => {
      let at = spot;
      onReset((next: Spot) => {
        at = next;
      });
      const sweep = useShapeCast({
        shape: BALL,
        direction: RIGHT,
        origin: () => {
          casts.count += 1;
          return at;
        },
      });
      sweeps.push(sweep);
      onUpdate(() => {
        seen.push({ distance: round(sweep.distance), entity: sweep.entity });
      });
    });
    await engine.use(Ranger._plugin);
    const poolDef = defineActorPool(Ranger, { size: 1 });
    await engine.use(poolDef.plugin);
    const pool = engine.run(() => useActorPool(poolDef));

    const id = pool.acquire({ x: 0, y: 0 });
    await step(2);
    expect(seen.at(-1)?.distance).toBe(8);

    const release = async () => {
      pool.release(id);
      await step(2);
      seen.length = 0;
    };
    await release();
    // The release applies at the end of its frame: from then on nothing is cast.
    const released = casts.count;
    await step();
    expect([sweeps[0]?.hit, casts.count]).toEqual([false, released]);
    command = () => void pool.acquire({ x: 0, y: 30 });
    await step();
    expect(seen).toEqual([{ distance: 13, entity: second }]);

    // Retaken while the simulation is held: nothing is cast, and the former hit is not read.
    await release();
    const resume = engine.time.holdSimulation();
    const held = casts.count;
    command = () => void pool.acquire({ x: 0, y: 0 });
    await step();
    expect([seen.length, seen[0]?.distance, casts.count]).toEqual([1, 0, held]);
    resume();
    await step();
    expect(seen.at(-1)?.distance).toBe(8);
  });

  it("two engines sweep apart", async () => {
    const { useShapeCast } = shapes();
    const first = await openWorld();
    const second = await openWorld();
    const far = first.wall(10);
    const close = second.wall(5);
    // The same id in the two engines: ignoring it in one does not touch the other.
    expect(close).toBe(far);
    const open = (world: typeof first, ignore?: EntityId) =>
      world.engine.run(() => useShapeCast({ shape: BALL, direction: RIGHT, ignore }));
    const a = open(first);
    const b = open(second);
    const skipping = open(second, far);
    await first.step();
    expect([round(a.distance), b.distance]).toEqual([8, 0]);
    await second.step();
    await first.step();
    expect([round(a.distance), round(b.distance), skipping.hit]).toEqual([8, 3, false]);

    await first.handle.dispose();
    await second.step();
    expect([a.hit, a.distance, round(b.distance)]).toEqual([false, 0, 3]);
  });

  it("sweep options per cast", async () => {
    const { useShapeCast } = shapes();
    const { engine, wall, step } = await openWorld();
    wall(10);
    const near = wall(0, 5);
    wall(0, 8);
    // Neither `origin` nor `angle`: the world origin, not turned.
    const options: physics2d.ShapeCastOpts = { shape: BALL, direction: RIGHT };
    const sweep = engine.run(() => useShapeCast(options));
    const read: Array<number | undefined> = [];
    const cast = async () => {
      await step();
      read.push(round(sweep.distance));
    };
    await cast();
    options.shape = { type: "sphere", radius: 2 };
    await cast();
    options.shape = { type: "box", w: 2, h: 6 };
    await cast();
    options.angle = () => Math.PI / 2;
    await cast();
    options.shape = BALL;
    options.origin = () => ({ x: 2, y: 0 });
    await cast();
    options.origin = undefined;
    options.direction = UP_Y;
    await cast();
    options.ignore = near;
    await cast();
    expect(read).toEqual([8, 7, 8, 6, 6, 3, 6]);

    // `groups` and `maxDist` stay those of the call.
    wall(5, 20, { group: Groups.ground });
    wall(10, 20, { group: Groups.wall });
    const at = () => ({ x: 0, y: 20 });
    const aimed = (maxDist: number): physics2d.ShapeCastOpts => ({
      shape: BALL,
      direction: RIGHT,
      origin: at,
      groups: [Groups.wall],
      maxDist,
    });
    const long = aimed(20);
    const short = aimed(5);
    const held = [long, short].map((each) => engine.run(() => useShapeCast(each)));
    long.groups = [Groups.ground];
    long.maxDist = 1;
    short.maxDist = 20;
    await step();
    expect(held.map((each) => [each.hit, round(each.distance)])).toEqual([
      [true, 8],
      [false, 0],
    ]);
  });

  it("a callback cast keeps the shape", async () => {
    const { castShape, useShapeCast } = shapes();
    const { engine, physics, wall, step } = await openWorld();
    wall(10);
    const at = { x: 0, y: 0 };
    let inner = 0;
    // A box of half width 3 stops at 6: the ball of radius 1 of the sweep stops at 8.
    const other = () => {
      const shape: physics2d.QueryShape = { type: "box", w: 6, h: 2 };
      inner = castShape(physics, { shape, origin: at, direction: RIGHT }).distance;
    };
    const aimed: physics2d.ShapeCastOpts[] = [
      {
        shape: BALL,
        direction: RIGHT,
        origin: () => {
          other();
          return at;
        },
      },
      {
        shape: BALL,
        direction: RIGHT,
        angle: () => {
          other();
          return 0;
        },
      },
    ];
    const held = aimed.map((each) => engine.run(() => useShapeCast(each)));
    await step();
    expect(round(inner)).toBe(6);
    expect(held.map((each) => round(each.distance))).toEqual([8, 8]);
  });

  it("bad sweep in a frame", async () => {
    const { useShapeCast } = shapes();
    const { engine, wall, step } = await openWorld();
    wall(10);
    const codes: string[] = [];
    engine.errors.on((event) => void codes.push(event.code));
    const at = { x: 0, y: 0 };
    let broken = false;
    const thrower = <T>(value: T) => {
      if (broken) throw new Error("no value");
      return value;
    };
    const good = (): physics2d.ShapeCastOpts => ({
      shape: BALL,
      direction: RIGHT,
      origin: () => at,
    });
    const sized = good();
    const aimed = good();
    const open = (options: physics2d.ShapeCastOpts) => engine.run(() => useShapeCast(options));
    // The good sweep comes last: the bad ones do not skip it.
    const all = [
      open(sized),
      open(aimed),
      open({ ...good(), origin: () => thrower(at) }),
      open({ ...good(), angle: () => thrower(0) }),
      open(good()),
    ];
    await step();
    expect(all.map((each) => round(each.distance))).toEqual([8, 8, 8, 8, 8]);

    sized.shape = { type: "sphere", radius: -1 };
    aimed.direction = { x: 0, y: 0 };
    broken = true;
    at.x = 1;
    await step();
    expect(all.map((each) => [each.hit, round(each.distance)])).toEqual([
      [false, 0],
      [false, 0],
      [false, 0],
      [false, 0],
      [true, 7],
    ]);
    expect(codes).toEqual([
      "PHYSICS2D:INVALID_COLLIDER",
      "PHYSICS2D:INVALID_QUERY",
      "CORE:PLUGIN_RUNTIME_ERROR",
      "CORE:PLUGIN_RUNTIME_ERROR",
    ]);
  });

  it("unknown sweep group", async () => {
    const { useShapeCast } = shapes();
    const { engine } = await openWorld();
    const before = engine.getStats().hookListeners;
    const open = () => useShapeCast({ shape: BALL, direction: RIGHT, groups: ["nope"] });
    expect(codeOf(() => engine.run(open))).toBe("PHYSICS2D:UNKNOWN_LAYER");
    expect(engine.getStats().hookListeners).toBe(before);
  });
});
