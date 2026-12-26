/**
 * `touching`, `onEnter` and `onExit` of the collider handles: real engine, real WASM, real
 * plugins, in 2D and 3D. A sensor `zone` is a static actor; the others are bodies of the service.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent, type GwenEngine } from "#gwen/core";
import { defineActor, defineActorPool, definePrefab, useActorPool, useEntityId } from "#gwen/actor";
import {
  createRealEngine,
  hotReplaceActor,
  setEntityDormant,
  type RealEngineHandle,
} from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";
import * as p3 from "@gwenjs/physics3d";

declare const __GWEN_DEV__: boolean;

type Handle = p2.SphereColliderHandle;

interface Ball {
  /** Of a ball; 0 with `halfWidth`. */
  readonly radius: number;
  /** A box of this half width and of half height 5 in place of the ball. */
  readonly halfWidth?: number;
  readonly offsetX?: number;
  readonly sensor?: boolean;
}

interface Service {
  add(id: EntityId, kind: "fixed" | "dynamic", x: number, balls: Ball[], vx?: number): void;
  move(id: EntityId, x: number, y?: number): void;
  removeBody(id: EntityId): void;
  state(id: EntityId, colliderId: number): p2.SensorState;
  /** `updateSensorState`: 2D counts one more, 3D writes a count of 7. */
  write(id: EntityId, colliderId: number): void;
}

/** The plugin option of the event merge; left out, the plugin default. */
interface Merge {
  readonly coalesceEvents?: boolean;
}

interface Dim {
  readonly variant: "physics2d" | "physics3d";
  /** The count after `write` on a sensor that counts 1. */
  readonly written: number;
  install(engine: GwenEngine, merge?: Merge): Promise<Service>;
  fixed(): { disable(): void };
  dynamic(gravityScale: number): void;
  ball(options: Ball): Handle;
  /** A box sensor 0.04 wide and 10 high, 0.25 right of the body. */
  blade(): Handle;
}

const gravity = -10;
const shared = { maxEntities: 32, qualityPreset: "medium" } as const;
const material = { friction: 0, restitution: 1 };

const dim2d: Dim = {
  variant: "physics2d",
  written: 2,
  async install(engine, merge) {
    const config = { ...shared, ...merge, gravity: { x: 0, y: gravity }, pixelsPerMeter: 1 };
    await engine.use(p2.Physics2DPlugin(config));
    const physics = engine.inject("physics2d");
    return {
      add(id, kind, x, balls, vx = 0) {
        const initialVelocity = { vx, vy: 0 };
        const body = { gravityScale: 0, linearDamping: 0, initialVelocity };
        physics.addRigidBody(id, kind, x, 0, body);
        balls.forEach(({ radius, halfWidth, offsetX = 0, sensor = false }, colliderId) => {
          const options = { ...material, offsetX, isSensor: sensor, colliderId };
          if (halfWidth === undefined) physics.addBallCollider(id, radius, options);
          else physics.addBoxCollider(id, halfWidth, 5, options);
        });
      },
      move(id, x, y = 0) {
        physics.teleportBody(id, x, y);
        physics.setLinearVelocity(id, 0, 0);
      },
      removeBody: (id) => void physics.removeBody(id),
      state: (id, colliderId) => physics.getSensorState(id, colliderId),
      write: (id, colliderId) => physics.updateSensorState(id, colliderId, true),
    };
  },
  fixed: () => p2.useStaticBody(),
  dynamic: (gravityScale) => void p2.useDynamicBody({ gravityScale }),
  ball: (options) => p2.useSphereCollider(options),
  blade: () => p2.useBoxCollider({ w: 0.04, h: 10, offsetX: 0.25, sensor: true }),
};

const dim3d: Dim = {
  variant: "physics3d",
  written: 7,
  async install(engine, merge) {
    const config = { ...shared, ...merge, gravity: { x: 0, y: gravity, z: 0 } };
    await engine.use(p3.Physics3DPlugin(config));
    const physics = engine.inject("physics3d");
    return {
      add(id, kind, x, balls, vx = 0) {
        physics.createBody(id, {
          kind,
          initialPosition: { x, y: 0, z: 0 },
          initialLinearVelocity: { x: vx, y: 0, z: 0 },
          gravityScale: 0,
          linearDamping: 0,
        });
        balls.forEach(({ radius, halfWidth, offsetX = 0, sensor = false }, colliderId) => {
          const shape =
            halfWidth === undefined
              ? ({ type: "sphere", radius } as const)
              : ({ type: "box", halfX: halfWidth, halfY: 5, halfZ: 5 } as const);
          const rest = { shape, offsetX, isSensor: sensor, colliderId };
          physics.addCollider(id, { ...material, ...rest });
        });
      },
      move(id, x, y = 0) {
        const still = { x: 0, y: 0, z: 0 };
        physics.setBodyState(id, { position: { x, y, z: 0 }, linearVelocity: still });
      },
      removeBody: (id) => void physics.removeBody(id),
      state: (id, colliderId) => physics.getSensorState(id, colliderId),
      write: (id, colliderId) => physics.updateSensorState(id, colliderId, true, 7),
    };
  },
  fixed: () => p3.useStaticBody(),
  dynamic: (gravityScale) => void p3.useDynamicBody({ gravityScale }),
  ball: (options) => p3.useSphereCollider(options),
  blade: () => p3.useBoxCollider({ w: 0.04, h: 10, d: 10, offsetX: 0.25, sensor: true }),
};

// A component, so that a release or a sleep can mark the entity dormant.
const Marker = defineComponent({
  name: "TouchMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

function first<T>(made: readonly T[]): T {
  const [value] = made;
  if (value === undefined) throw new Error("the factory did not run");
  return value;
}

/** An engine with the plugin of `dim`, released after the test, or now when the install throws. */
async function boot(dim: Dim, merge?: Merge) {
  const handle = await createRealEngine({ variant: dim.variant, maxEntities: 32 });
  let kept = false;
  try {
    const service = await dim.install(handle.engine, merge);
    opened.push(handle);
    kept = true;
    return { handle, service };
  } finally {
    if (!kept) await handle.dispose();
  }
}

async function open(dim: Dim, merge?: Merge) {
  const { handle, service } = await boot(dim, merge);
  const { engine } = handle;
  const errors: string[] = [];
  engine.hooks.hook("engine:error", (error) => void errors.push(error.code));
  // Each call of the hook: entity, sensor id, count, active. And the object it got.
  const changes: [EntityId, number, number, boolean][] = [];
  const states: p2.SensorState[] = [];
  engine.hooks.hook("physics:sensor:changed", (entity, sensorId, state) => {
    changes.push([entity, sensorId, state.contactCount, state.isActive]);
    states.push(state);
  });
  // Registered after the plugin: it runs after the physics step, before its dispatch.
  let afterStep: (() => void) | undefined;
  engine.hooks.hook("engine:before-update", () => {
    const run = afterStep;
    afterStep = undefined;
    run?.();
  });
  const define = async <T>(factory: () => T) => {
    const made: T[] = [];
    const Actor = defineActor(Prefab, () => void made.push(factory()));
    await engine.use(Actor._plugin);
    return { Actor, made };
  };
  return {
    engine,
    service,
    errors,
    changes,
    states,
    step: (frames = 2) => handle.advance(frames, 1 / 60),
    afterStep: (run: () => void) => void (afterStep = run),
    other(x: number, balls: Ball[] = [{ radius: 0.5 }], kind: "fixed" | "dynamic" = "dynamic") {
      const id = engine.createEntity();
      engine.addComponent(id, Marker, { v: 0 });
      service.add(id, kind, x, balls);
      return id;
    },
    async actor<T>(factory: () => T) {
      const { Actor, made } = await define(factory);
      const id = engine.run(() => Actor._plugin.spawn());
      return { id, parts: first(made) };
    },
    async pooled<T>(factory: () => T) {
      const { Actor, made } = await define(factory);
      const Pool = defineActorPool(Actor, { size: 1 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const acquire = () => engine.run(() => pool.acquire());
      const id = acquire();
      return { id, parts: first(made), acquire, release: () => pool.release(id) };
    },
  };
}

/** A static actor with one sensor of radius 2 at the origin. */
const zone = (dim: Dim) => () => {
  const body = dim.fixed();
  return { body, sensor: dim.ball({ radius: 2, sensor: true }) };
};

/** The calls of `handle`, in order. The members are checked first: a handle without them fails. */
function listen(handle: Handle): [string, EntityId][] {
  const members = { onEnter: expect.any(Function), onExit: expect.any(Function) };
  expect(handle).toMatchObject({ touching: 0, ...members });
  const log: [string, EntityId][] = [];
  handle.onEnter((other) => void log.push(["enter", other]));
  handle.onExit((other) => void log.push(["exit", other]));
  return log;
}

const seen = (handle: Handle, log: [string, EntityId][]) => [handle.touching, log];

/** A static actor with sensors `a` at x 0 and `b` at x 3, of radius 2; `a` heard `other`. */
async function twoSensors(dim: Dim) {
  const world = await open(dim);
  const { parts } = await world.actor(() => {
    dim.fixed();
    const sensor = { radius: 2, sensor: true };
    return { a: dim.ball(sensor), b: dim.ball({ ...sensor, offsetX: 3 }) };
  });
  const { a, b } = parts;
  const logA = listen(a);
  const logB = listen(b);
  const other = world.other(100);
  // First in the box of `b` only, then in `a`: the two ends then come in the order `a`, `b`.
  world.service.move(other, 5.3, 2.3);
  await world.step();
  world.service.move(other, 1.2, 1.9);
  await world.step();
  expect([seen(a, logA), seen(b, logB)]).toEqual([
    [1, [["enter", other]]],
    [0, []],
  ]);
  return { world, a, b, logA, logB, other };
}

describe.each([dim2d, dim3d])("touches, $variant", (dim) => {
  it("sensor", async () => {
    for (const order of ["other first", "actor first"]) {
      const world = await open(dim);
      const early = order === "other first" ? world.other(0) : undefined;
      const { parts } = await world.actor(zone(dim));
      const log = listen(parts.sensor);
      const other = early ?? world.other(0);
      await world.step();
      expect(seen(parts.sensor, log), order).toEqual([1, [["enter", other]]]);
      world.service.move(other, 100);
      await world.step();
      const calls = [
        ["enter", other],
        ["exit", other],
      ];
      expect(seen(parts.sensor, log), order).toEqual([0, calls]);
    }

    // A sensor of the service has no handle: it is counted all the same.
    const world = await open(dim);
    const area = world.other(0, [{ radius: 2, sensor: true }], "fixed");
    const near = world.other(100);
    const far = world.other(-100);
    const counts: number[] = [];
    const moves = [
      [near, 1],
      [far, -1],
      [near, 100],
      [far, -100],
    ] as const;
    for (const [id, x] of moves) {
      world.service.move(id, x);
      await world.step();
      counts.push(world.service.state(area, 0).contactCount);
    }
    expect(counts).toEqual([1, 2, 1, 0]);
    // Twice for the entity of the sensor, and for the collider of each other body.
    expect(world.changes).toEqual([
      [area, 0, 1, true],
      [near, 0, 1, true],
      [far, 0, 1, true],
      [near, 0, 0, false],
      [area, 0, 0, false],
      [far, 0, 0, false],
    ]);
    // The hook and `getSensorState` give an object of their own.
    expect(new Set(world.states).size).toBe(6);
    expect(world.service.state(area, 0)).not.toBe(world.service.state(area, 0));
  });

  it("dead enemy", async () => {
    const world = await open(dim);
    const { id, parts } = await world.actor(zone(dim));
    const log = listen(parts.sensor);
    const count = () => world.service.state(id, parts.sensor.colliderId).contactCount;
    const dies = world.other(-1);
    const stays = world.other(1);
    await world.step();
    expect([parts.sensor.touching, log.length, count()]).toEqual([2, 2, 2]);
    world.engine.destroyEntity(dies);
    await world.step();
    expect([parts.sensor.touching, log.slice(2), count()]).toEqual([1, [["exit", dies]], 1]);
    world.service.move(stays, 100);
    await world.step();
    expect([parts.sensor.touching, log.slice(3), count()]).toEqual([0, [["exit", stays]], 0]);
    // The owner dies: the hook runs for the other body, not for the sensor.
    world.service.move(stays, 1);
    await world.step();
    const heard = world.changes.length;
    world.engine.destroyEntity(id);
    await world.step();
    expect(world.changes.slice(heard)).toEqual([[stays, 0, 0, false]]);
  });

  it("two actors hear", async () => {
    for (const sensors of [false, true]) {
      const world = await open(dim);
      const colliders = (radius: number) => {
        const solid = dim.ball({ radius });
        return sensors ? [solid, dim.ball({ radius: 2, sensor: true })] : [solid];
      };
      const ground = await world.actor(() => {
        dim.fixed();
        return colliders(1);
      });
      const faller = await world.actor(() => {
        dim.dynamic(1);
        return colliders(0.5);
      });
      const sides = [
        ...ground.parts.map((handle) => ({ handle, log: listen(handle), other: faller.id })),
        ...faller.parts.map((handle) => ({ handle, log: listen(handle), other: ground.id })),
      ];
      world.service.move(faller.id, 0, 1.45);
      await world.step(10);
      for (const { handle, log, other } of sides) {
        expect(seen(handle, log)).toEqual([1, [["enter", other]]]);
      }
      world.service.move(faller.id, 100);
      await world.step();
      for (const { handle, log, other } of sides) {
        const calls = [
          ["enter", other],
          ["exit", other],
        ];
        expect(seen(handle, log)).toEqual([0, calls]);
      }
    }
  });

  it("two colliders", async () => {
    const world = await open(dim);
    const { id, parts } = await world.actor(zone(dim));
    const log = listen(parts.sensor);
    const state = () => world.service.state(id, parts.sensor.colliderId);
    const other = world.other(-1.5, [{ radius: 0.5 }, { radius: 0.5, offsetX: 3 }]);
    await world.step();
    expect(seen(parts.sensor, log)).toEqual([1, [["enter", other]]]);
    // Pairs of colliders are counted, bodies are touched.
    expect(state()).toEqual({ contactCount: 2, isActive: true });
    // One collider leaves, the other stays.
    world.service.move(other, -3);
    await world.step();
    expect(seen(parts.sensor, log)).toEqual([1, [["enter", other]]]);
    world.service.move(other, 100);
    await world.step();
    const calls = [
      ["enter", other],
      ["exit", other],
    ];
    expect(seen(parts.sensor, log)).toEqual([0, calls]);
    // `updateSensorState` changes `getSensorState`: the handle and the hook hear nothing.
    world.service.move(other, -3);
    await world.step();
    expect(state()).toEqual({ contactCount: 1, isActive: true });
    const heard = world.changes.length;
    world.service.write(id, parts.sensor.colliderId);
    await world.step();
    expect(state()).toEqual({ contactCount: dim.written, isActive: true });
    expect([parts.sensor.touching, log.length, world.changes.length]).toEqual([1, 3, heard]);
  });

  it("end start end", async () => {
    // In one step, a fast ball leaves the blade, comes back and leaves again.
    const cross = async (merge?: Merge) => {
      const world = await open(dim, merge);
      const { parts } = await world.actor(() => {
        dim.fixed();
        return dim.blade();
      });
      const log = listen(parts);
      for (const x of [-0.5, 0.5]) world.other(x, [{ radius: 0, halfWidth: 0.05 }], "fixed");
      const fast = world.engine.createEntity();
      world.service.add(fast, "dynamic", 0, [{ radius: 0.1 }], 220);
      await world.step(2);
      const before = [parts.touching, log.splice(0).length > 0];
      await world.step(1);
      return { fast, seen: [before, parts.touching, log] };
    };
    const merged = await cross();
    const every = await cross({ coalesceEvents: false });

    expect([merged.seen, every.seen]).toEqual([
      [[1, true], 0, [["exit", merged.fast]]],
      [
        [1, true],
        0,
        [
          ["exit", every.fast],
          ["enter", every.fast],
          ["exit", every.fast],
        ],
      ],
    ]);
  });

  it("pool life", async () => {
    const world = await open(dim);
    const area = await world.actor(zone(dim));
    const pooled = await world.pooled(() => {
      dim.dynamic(0);
      return dim.ball({ radius: 0.5 });
    });
    const areaLog = listen(area.parts.sensor);
    const log = listen(pooled.parts);
    await world.step();
    expect(seen(pooled.parts, log)).toEqual([1, [["enter", area.id]]]);
    pooled.release();
    await world.step();
    expect(seen(pooled.parts, log)).toEqual([0, [["enter", area.id]]]);
    const left = [
      ["enter", pooled.id],
      ["exit", pooled.id],
    ];
    expect(seen(area.parts.sensor, areaLog)).toEqual([0, left]);
    expect(pooled.acquire()).toBe(pooled.id);
    world.service.move(pooled.id, 50);
    await world.step();
    expect(seen(pooled.parts, log)).toEqual([0, [["enter", area.id]]]);
    world.service.move(pooled.id, 0);
    await world.step();
    const twice = [
      ["enter", area.id],
      ["enter", area.id],
    ];
    expect(seen(pooled.parts, log)).toEqual([1, twice]);
    expect(seen(area.parts.sensor, areaLog)).toEqual([1, [...left, ["enter", pooled.id]]]);
    if (!__GWEN_DEV__) return;
    // A hot swap drops no count: only the death of the entity does. A body of the service stays
    // as it is; one of the composables is built again, and its pairs end then start.
    for (const body of ["service", "composables"] as const) {
      const swapped = await open(dim);
      const made = new Set<EntityId>();
      const factory = () => {
        if (body === "composables") return void zone(dim)();
        const id = useEntityId();
        if (!made.has(id)) swapped.service.add(id, "fixed", 0, [{ radius: 2, sensor: true }]);
        made.add(id);
      };
      const version = () => defineActor("SwappedZone", Prefab, factory);
      const [old, next] = [version(), version()];
      await swapped.engine.use(old._plugin);
      const id = swapped.engine.run(() => old._plugin.spawn());
      swapped.other(-1);
      swapped.other(1);
      await swapped.step();
      const count = () => swapped.service.state(id, 0).contactCount;
      const heard = swapped.changes.length;
      expect(count(), body).toBe(2);
      expect(await hotReplaceActor(old, next)).toMatchObject({ status: "applied", count: 1 });
      expect(swapped.changes.length, body).toBe(heard);
      // In 3D, Rust answers: it dropped the count with the body it built again.
      const rust = body === "composables" && dim.variant === "physics3d";
      expect(count(), body).toBe(rust ? 0 : 2);
      await swapped.step();
      const own = swapped.changes.slice(heard).filter(([entity]) => entity === id);
      const calls = own.map(([, , contacts, isActive]) => [contacts, isActive]);
      const rebuilt = [
        [0, false],
        [1, true],
      ];
      expect([count(), calls], body).toEqual([2, body === "service" ? [] : rebuilt]);
    }
  });

  it("dropped start", async () => {
    const world = await open(dim);
    const { id, parts } = await world.actor(zone(dim));
    const log = listen(parts.sensor);
    // What `getSensorState` counts, and what the hook said of the sensor since the last read.
    let read = 0;
    const counted = () => {
      const calls = world.changes.slice(read).filter(([entity]) => entity === id);
      read = world.changes.length;
      const { contactCount } = world.service.state(id, parts.sensor.colliderId);
      return [contactCount, calls.map(([, , count, isActive]) => [count, isActive])];
    };
    const sleeper = world.other(100);
    const replaced = world.other(-100);
    await world.step();
    // Each start is in the buffer when its entity falls asleep, or loses its body. One frame:
    // the end of the pair, at the next one, would hide a start that was written.
    world.service.move(sleeper, 0);
    world.afterStep(() => void setEntityDormant(world.engine, sleeper, true));
    await world.step(1);
    expect(seen(parts.sensor, log)).toEqual([0, []]);
    // A dropped start is counted, and the hook hears it: only the handle does not.
    expect(counted()).toEqual([1, [[1, true]]]);
    world.service.move(replaced, 1);
    world.afterStep(() => world.service.removeBody(replaced));
    await world.step(1);
    expect(seen(parts.sensor, log)).toEqual([0, []]);
    // The sleeper's pair ended, then the other started: its body is gone, its start is counted.
    expect(counted()).toEqual([
      1,
      [
        [0, false],
        [1, true],
      ],
    ]);
    setEntityDormant(world.engine, sleeper, false);
    await world.step(3);
    expect(seen(parts.sensor, log)).toEqual([1, [["enter", sleeper]]]);
    // The wake ends the old pair and finds it again.
    expect(counted()).toEqual([
      1,
      [
        [0, false],
        [1, true],
      ],
    ]);
  });

  it("dropped start, two sensors", async () => {
    for (const drop of ["asleep", "no body", "destroyed"]) {
      const { world, a, b, logA, logB, other } = await twoSensors(dim);
      // `b` starts in a step whose dispatch drops it.
      world.service.move(other, 1.5, 0.5);
      world.afterStep(() => {
        if (drop === "asleep") void setEntityDormant(world.engine, other, true);
        else if (drop === "no body") world.service.removeBody(other);
        else world.engine.destroyEntity(other);
      });
      await world.step(3);
      const calls = [
        ["enter", other],
        ["exit", other],
      ];
      expect([seen(a, logA), seen(b, logB)], drop).toEqual([
        [0, calls],
        [0, []],
      ]);
    }
  });

  it("dropped start, the heard end alone", async () => {
    const { world, a, logA, other } = await twoSensors(dim);
    // Asleep for one dispatch only: the world keeps the pair of `b`, which nothing heard.
    world.service.move(other, 1.5, 0.5);
    world.afterStep(() => void setEntityDormant(world.engine, other, true));
    await world.step(1);
    setEntityDormant(world.engine, other, false);
    // Out of `a`, still in `b`.
    world.service.move(other, 4);
    await world.step();
    const calls = [
      ["enter", other],
      ["exit", other],
    ];
    expect(seen(a, logA)).toEqual([0, calls]);
  });

  it("dropped start, two colliders", async () => {
    const world = await open(dim);
    const { parts } = await world.actor(zone(dim));
    const log = listen(parts.sensor);
    // c1 on the body, c2 3 to its right. At 0 only c1 is in the zone, at -1.5 both are.
    const other = world.other(100, [{ radius: 0.5 }, { radius: 0.5, offsetX: 3 }]);
    world.service.move(other, 0);
    await world.step();
    expect(seen(parts.sensor, log)).toEqual([1, [["enter", other]]]);
    // c2 starts in a dispatch that drops it; the other wakes before the next step.
    world.service.move(other, -1.5);
    world.afterStep(() => void setEntityDormant(world.engine, other, true));
    await world.step(1);
    setEntityDormant(world.engine, other, false);
    // c2 leaves, c1 stays.
    world.service.move(other, 0);
    await world.step();
    expect(seen(parts.sensor, log)).toEqual([1, [["enter", other]]]);
    world.service.move(other, 100);
    await world.step();
    const calls = [
      ["enter", other],
      ["exit", other],
    ];
    expect(seen(parts.sensor, log)).toEqual([0, calls]);
  });

  it("off or removed", async () => {
    const world = await open(dim);
    const zones = [];
    for (const x of [0, 20, 40]) {
      const { id, parts } = await world.actor(zone(dim));
      const log = listen(parts.sensor);
      world.service.move(id, x);
      zones.push({ ...parts, log, other: world.other(x) });
    }
    await world.step();
    expect(zones.map(({ sensor }) => sensor.touching)).toEqual([1, 1, 1]);
    const [removed, off, disabled] = zones;
    removed?.sensor.remove();
    expect(removed?.sensor.touching).toBe(0);
    if (off !== undefined) off.sensor.enabled = false;
    disabled?.body.disable();
    await world.step();
    const enter = zones.map(({ other }) => ["enter", other]);
    expect(zones.map(({ sensor, log }) => seen(sensor, log))).toEqual([
      [0, [enter[0]]],
      [0, [enter[1], ["exit", off?.other]]],
      [0, [enter[2], ["exit", disabled?.other]]],
    ]);
  });

  it("callback ends", async () => {
    for (const end of ["destroy", "release", "remove"]) {
      const world = await open(dim);
      const actor = await world.pooled(zone(dim));
      const { sensor } = actor.parts;
      const log = listen(sensor);
      const heard: EntityId[] = [];
      sensor.onEnter(() => {
        if (end === "destroy") world.engine.destroyEntity(actor.id);
        else if (end === "release") actor.release();
        else sensor.remove();
      });
      sensor.onEnter((other) => void heard.push(other));
      const other = world.other(0);
      await world.step();
      world.service.move(other, 100);
      await world.step();
      expect([heard, seen(sensor, log), world.errors], end).toEqual([
        [other],
        [0, [["enter", other]]],
        [],
      ]);
    }
  });

  it("throw", async () => {
    const world = await open(dim);
    const zones = [await world.actor(zone(dim)), await world.actor(zone(dim))];
    const sensors = zones.map(({ parts }) => parts.sensor);
    world.service.move(first(zones.slice(1)).id, 20);
    const logs = sensors.map(listen);
    let thrown = 0;
    for (const sensor of sensors) {
      sensor.onEnter(() => {
        thrown += 1;
        throw new Error("boom");
      });
    }
    const others = [world.other(0), world.other(20)];
    await world.step();
    const name = `@gwenjs/${dim.variant}`;
    expect([
      world.errors,
      world.engine.isolated().map((target) => target.id),
      sensors.map((sensor) => sensor.touching),
      thrown,
    ]).toEqual([["CORE:PLUGIN_RUNTIME_ERROR"], [name], [1, 1], 1]);
    world.engine.reenable(name);
    for (const other of others) world.service.move(other, 100);
    await world.step();
    expect([sensors.map((sensor) => sensor.touching), thrown]).toEqual([[0, 0], 1]);
    // No call of the thrown step comes back: one exit each, at most one enter in all.
    const calls = logs.flat().map(([kind]) => kind);
    expect(calls.filter((kind) => kind === "exit")).toHaveLength(2);
    expect(calls.filter((kind) => kind === "enter")).toHaveLength(1);

    // The same in a handler of the hook: one destroys the other, one throws.
    for (const end of ["destroy", "throw"]) {
      const heard = await open(dim);
      const { id, parts } = await heard.actor(zone(dim));
      const [first, second] = [heard.other(100), heard.other(-100)];
      heard.engine.hooks.hook("physics:sensor:changed", (entity) => {
        if (end === "throw") throw new Error("boom");
        if (entity === id && heard.engine.isAlive(first)) heard.engine.destroyEntity(first);
      });
      const count = () => heard.service.state(id, parts.sensor.colliderId).contactCount;
      heard.service.move(first, -1);
      heard.service.move(second, 1);
      await heard.step();
      const inside = end === "destroy" ? 1 : 2;
      expect([count(), parts.sensor.touching], end).toEqual([inside, inside]);
      heard.service.move(second, 100);
      await heard.step();
      expect([count(), parts.sensor.touching], end).toEqual([inside - 1, inside - 1]);
      const codes = new Set(heard.errors);
      expect([...codes], end).toEqual(end === "throw" ? ["CORE:PLUGIN_RUNTIME_ERROR"] : []);
    }
  });

  it("two engines", async () => {
    const make = async (x: number) => {
      const world = await open(dim);
      const actor = await world.actor(zone(dim));
      const log = listen(actor.parts.sensor);
      return { world, actor, log, other: world.other(x) };
    };
    const near = await make(0);
    const far = await make(100);
    await near.world.step();
    await far.world.step();

    expect([far.actor.id, far.other]).toEqual([near.actor.id, near.other]);
    expect(seen(near.actor.parts.sensor, near.log)).toEqual([1, [["enter", near.other]]]);
    expect(seen(far.actor.parts.sensor, far.log)).toEqual([0, []]);
    const count = ({ world, actor }: typeof near) =>
      world.service.state(actor.id, actor.parts.sensor.colliderId).contactCount;
    expect([count(near), count(far)]).toEqual([1, 0]);

    // The plugin, unused then used again, counts from nothing.
    const world = await open(dim);
    const sensor = [{ radius: 2, sensor: true }];
    const area = world.other(0, sensor, "fixed");
    const inside = world.other(1);
    await world.step();
    expect(world.service.state(area, 0)).toEqual({ contactCount: 1, isActive: true });
    await world.engine.unuse(`@gwenjs/${dim.variant}`);
    const service = await dim.install(world.engine);
    service.add(area, "fixed", 0, sensor);
    expect(service.state(area, 0)).toEqual({ contactCount: 0, isActive: false });
    const heard = world.changes.length;
    service.add(inside, "dynamic", 1, [{ radius: 0.5 }]);
    await world.step();
    expect(world.changes.slice(heard)).toContainEqual([area, 0, 1, true]);
    expect(service.state(area, 0)).toEqual({ contactCount: 1, isActive: true });
  });
});

/** A 2D tilemap chunk of one box, 2 wide, its top at `y = 0`. */
const chunk = (key: string) => ({
  key,
  chunkX: 0,
  chunkY: 0,
  rects: [],
  checksum: key,
  colliders: [{ shape: "box" as const, hw: 1, hh: 0.5 }],
});

it("tilemap", async () => {
  const world = await open(dim2d);
  const physics = world.engine.inject("physics2d");
  const { id, parts } = await world.actor(() => {
    dim2d.dynamic(0);
    return dim2d.ball({ radius: 0.5, sensor: true });
  });
  const log = listen(parts);
  world.service.move(id, 0, 50);
  physics.loadTilemapPhysicsChunk(chunk("0:0"), -1, -0.5);
  physics.loadTilemapPhysicsChunk(chunk("1:0"), 1, -0.5);
  const counts: number[] = [];
  const at = async (x: number, y = 0) => {
    world.service.move(id, x, y);
    await world.step();
    counts.push(world.service.state(id, parts.colliderId).contactCount);
    return parts.touching;
  };

  expect([await at(0), await at(-1.5), await at(0, 50)]).toEqual([1, 1, 0]);
  // Asleep between the step and its dispatch: the start on the chunk is dropped.
  world.service.move(id, -1.5);
  world.afterStep(() => void setEntityDormant(world.engine, id, true));
  await world.step(1);
  const asleep = parts.touching;
  await world.step();
  setEntityDormant(world.engine, id, false);
  await world.step(3);
  expect([asleep, parts.touching, await at(0, 50), log]).toEqual([0, 1, 0, []]);
  // Each chunk is a pair of its own, for `getSensorState`.
  expect(counts).toEqual([2, 1, 0, 0]);
});

it("wrapped handles", async () => {
  const world = await open(dim3d);
  const { parts } = await world.actor(() => {
    p3.useStaticBody();
    const mesh = p3.useMeshCollider({
      vertices: new Float32Array([9, 0, -1, 11, 0, -1, 11, 0, 1, 9, 0, 1]),
      indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
      sensor: true,
    });
    const heights = new Float32Array(4);
    const field = p3.useHeightfieldCollider({ heights, rows: 2, cols: 2, scaleX: 4, scaleZ: 4 });
    const shape = { type: "sphere", radius: 1, sensor: true } as const;
    const shapes = [
      { ...shape, offsetX: 20 },
      { ...shape, offsetX: 24 },
    ];
    return { mesh, field, compound: p3.useCompoundCollider({ shapes }) };
  });
  const { mesh, field, compound } = parts;
  const meshLog = listen(mesh);
  const fieldLog = listen(field);
  const { colliders } = compound;
  expect(colliders.map((c) => c.colliderId)).toEqual(compound.colliderIds);
  const logs = [meshLog, fieldLog, ...colliders.map(listen)];
  const onMesh = world.other(10);
  const onField = world.engine.createEntity();
  const onShape = world.other(24);
  // It rests on the field by its weight.
  world.engine.inject("physics3d").createBody(onField, { initialPosition: { y: 0.45 } });
  const shape = { type: "sphere", radius: 0.5 } as const;
  world.engine.inject("physics3d").addCollider(onField, { colliderId: 0, shape });
  const counts = () => [mesh, field, ...colliders].map((handle) => handle.touching);
  await world.step();
  expect([counts(), logs]).toEqual([
    [1, 1, 0, 1],
    [[["enter", onMesh]], [["enter", onField]], [], [["enter", onShape]]],
  ]);
  for (const id of [onMesh, onField, onShape]) world.service.move(id, 100);
  await world.step();
  expect([counts(), logs.map((log) => log.at(-1))]).toEqual([
    [0, 0, 0, 0],
    [["exit", onMesh], ["exit", onField], undefined, ["exit", onShape]],
  ]);
});
