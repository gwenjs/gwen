/**
 * `coalesceEvents` with the real plugins, on a real engine, in 2D and 3D. Per pair of colliders
 * and per physics step, the first event is kept, and the last one when it is of the other kind.
 */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import { defineActor, definePrefab } from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";
import * as p3 from "@gwenjs/physics3d";

/** A ball, or a box by its half sizes. */
type Shape = { readonly radius: number } | { readonly hw: number; readonly hh: number };

interface Collider {
  readonly id: number;
  readonly shape: Shape;
  readonly offsetX?: number;
  readonly sensor?: boolean;
  readonly restitution?: number;
}

interface Body {
  readonly kind: "fixed" | "dynamic";
  readonly x: number;
  readonly y?: number;
  readonly vx?: number;
  readonly collider: Collider;
}

type Preset = "low" | "medium" | "high" | "esport";
const PRESETS = ["low", "medium", "high", "esport"] as const;

interface Options {
  /** Left out: the plugin default. */
  readonly merge?: boolean | undefined;
  readonly preset?: Preset;
  readonly gravityY?: number;
  /** 2D only: `hybrid` calls `physics:collision:batch`. */
  readonly eventMode?: "hybrid";
}

/** What a collider handle of an actor tells. */
interface Handle {
  readonly colliderId: number;
  readonly touching: number;
  onEnter(fn: (other: EntityId) => void): void;
  onExit(fn: (other: EntityId) => void): void;
}

interface Dim {
  readonly name: string;
  readonly variant: "physics2d" | "physics3d";
  /** Installs the plugin, and gives the call that adds a body of the service. */
  install(engine: GwenEngine, options: Options): Promise<(id: EntityId, body: Body) => void>;
  setSpeed(engine: GwenEngine, id: EntityId, vx: number): void;
  /** The composables, in an actor factory: a static body, or one that nothing slows. */
  declareBody(kind: "fixed" | "dynamic"): void;
  useCollider(collider: Collider): Handle;
  onContact(fn: (other: EntityId) => void): void;
  onContactEnd(fn: (other: EntityId) => void): void;
  onAnyContact(fn: (a: EntityId, b: EntityId, normal: number[]) => void): void;
}

const config = ({ merge, preset = "medium" }: Options) => ({
  maxEntities: 16,
  qualityPreset: preset,
  ...(merge === undefined ? {} : { coalesceEvents: merge }),
});

const dim2d: Dim = {
  name: "2D",
  variant: "physics2d",
  async install(engine, options) {
    const gravity = { x: 0, y: options.gravityY ?? 0 };
    const eventMode = options.eventMode ?? "pull";
    await engine.use(
      p2.Physics2DPlugin({ ...config(options), gravity, pixelsPerMeter: 1, eventMode }),
    );
    const physics = engine.inject("physics2d");
    return (id, { kind, x, y = 0, vx = 0, collider }) => {
      const initialVelocity = { vx, vy: 0 };
      physics.addRigidBody(id, kind, x, y, { mass: 1, linearDamping: 0, initialVelocity });
      const { shape, offsetX = 0, sensor = false, restitution = 0 } = collider;
      const rest = { offsetX, isSensor: sensor, restitution, friction: 0, colliderId: collider.id };
      if ("radius" in shape) physics.addBallCollider(id, shape.radius, rest);
      else physics.addBoxCollider(id, shape.hw, shape.hh, rest);
    };
  },
  setSpeed: (engine, id, vx) => engine.inject("physics2d").setLinearVelocity(id, vx, 0),
  declareBody(kind) {
    if (kind === "fixed") p2.useStaticBody();
    else p2.useDynamicBody({ gravityScale: 0, linearDamping: 0 });
  },
  useCollider({ shape, offsetX = 0, sensor = false, restitution = 0 }) {
    const rest = { offsetX, sensor, restitution, friction: 0 };
    return "radius" in shape
      ? p2.useSphereCollider({ radius: shape.radius, ...rest })
      : p2.useBoxCollider({ w: shape.hw * 2, h: shape.hh * 2, ...rest });
  },
  onContact: (fn) => p2.onContact(fn),
  onContactEnd: (fn) => p2.onContactEnd(fn),
  onAnyContact: (fn) =>
    void p2.onAnyContact((a, b, { normalX, normalY }) => fn(a, b, [normalX, normalY])),
};

const dim3d: Dim = {
  name: "3D",
  variant: "physics3d",
  async install(engine, options) {
    const gravity = { x: 0, y: options.gravityY ?? 0, z: 0 };
    await engine.use(p3.Physics3DPlugin({ ...config(options), gravity }));
    const physics = engine.inject("physics3d");
    return (id, { kind, x, y = 0, vx = 0, collider }) => {
      physics.createBody(id, {
        kind,
        initialPosition: { x, y, z: 0 },
        initialLinearVelocity: { x: vx, y: 0, z: 0 },
        mass: 1,
        linearDamping: 0,
      });
      const { shape, offsetX = 0, sensor = false, restitution = 0 } = collider;
      physics.addCollider(id, {
        offsetX,
        isSensor: sensor,
        restitution,
        friction: 0,
        colliderId: collider.id,
        shape:
          "radius" in shape
            ? { type: "sphere", radius: shape.radius }
            : { type: "box", halfX: shape.hw, halfY: shape.hh, halfZ: 5 },
      });
    };
  },
  setSpeed: (engine, id, vx) =>
    engine.inject("physics3d").setLinearVelocity(id, { x: vx, y: 0, z: 0 }),
  declareBody(kind) {
    if (kind === "fixed") p3.useStaticBody();
    else p3.useDynamicBody({ gravityScale: 0, linearDamping: 0 });
  },
  useCollider({ shape, offsetX = 0, sensor = false, restitution = 0 }) {
    const rest = { offsetX, sensor, restitution, friction: 0 };
    return "radius" in shape
      ? p3.useSphereCollider({ radius: shape.radius, ...rest })
      : p3.useBoxCollider({ w: shape.hw * 2, h: shape.hh * 2, d: 10, ...rest });
  },
  onContact: (fn) => p3.onContact(fn),
  onContactEnd: (fn) => p3.onContactEnd(fn),
  onAnyContact: (fn) =>
    void p3.onAnyContact((a, b, { normalX, normalY, normalZ }) =>
      fn(a, b, [normalX, normalY, normalZ]),
    ),
};

/** One event of `physics:collision`. A side is `name.colliderId`, the two sorted. */
interface Heard {
  readonly names: readonly string[];
  readonly pair: string;
  readonly started: boolean;
}

/** `names` are the two sides in the order told, `ids` their collider ids. */
function heardOf(names: string[], ids: (number | undefined)[], started: boolean): Heard {
  const sides = names.map((name, at) => `${name}.${ids[at]}`);
  return { names, pair: sides.sort().join("+"), started };
}

const show = ({ pair, started }: Heard): string => `${pair} ${started ? "start" : "end"}`;

/** A step with a pair that starts twice, or ends twice. */
const repeated = (step: readonly Heard[]): boolean => new Set(step.map(show)).size < step.length;

/** The rule on the events of one step: per pair the first, and the last one of the other kind. */
function merged(step: readonly Heard[]): Heard[] {
  const first = new Map<string, Heard>();
  const last = new Map<string, Heard>();
  for (const event of step) {
    if (!first.has(event.pair)) first.set(event.pair, event);
    last.set(event.pair, event);
  }
  return step.filter((event) => {
    const opening = first.get(event.pair);
    return (
      event === opening || (event === last.get(event.pair) && event.started !== opening?.started)
    );
  });
}

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

/** An engine with the plugin of `dim`, released after the test, or now when the install throws. */
async function boot(dim: Dim, options: Options) {
  const handle = await createRealEngine({ variant: dim.variant, maxEntities: 16 });
  let kept = false;
  try {
    const addBody = await dim.install(handle.engine, options);
    opened.push(handle);
    kept = true;
    return { handle, addBody };
  } finally {
    if (!kept) await handle.dispose();
  }
}

async function openWorld(dim: Dim, options: Options = {}) {
  const { handle, addBody } = await boot(dim, options);
  const { engine } = handle;
  const names = new Map<EntityId, string>();
  const nameOf = (id: EntityId): string => names.get(id) ?? String(id);
  let current: Heard[] = [];
  engine.hooks.hook("physics:collision", (contacts) => {
    for (const c of contacts) {
      const who = [nameOf(c.entityA), nameOf(c.entityB)];
      current.push(heardOf(who, [c.aColliderId, c.bColliderId], c.started));
    }
  });
  /** The events of one physics step. */
  const step = async (): Promise<Heard[]> => {
    current = [];
    await handle.advance(1, 1 / 60);
    return current;
  };
  return {
    engine,
    names,
    nameOf,
    step,
    async run(steps: number): Promise<Heard[][]> {
      const all: Heard[][] = [];
      for (let index = 0; index < steps; index += 1) all.push(await step());
      return all;
    },
    add(name: string, body: Body): EntityId {
      const id = engine.createEntity();
      names.set(id, name);
      addBody(id, body);
      return id;
    },
  };
}

/** Half width of the sensor: the measured one, and one a step enters and leaves at once. */
const MEASURED = 0.02;
const THIN = 0.005;
const STEPS = 120;
const SPEED = 220;

/** A very fast ball between two walls, across a sensor. */
function corridor(sensorHalf: number): readonly (readonly [string, Body])[] {
  const wall = (id: number, x: number): Body => ({
    kind: "fixed",
    x,
    collider: { id, shape: { hw: 0.05, hh: 5 }, restitution: 1 },
  });
  const sensor = { id: 3, shape: { hw: sensorHalf, hh: 5 }, sensor: true };
  const ball = { id: 9, shape: { radius: 0.1 }, restitution: 1 };
  return [
    ["leftWall", wall(1, -0.5)],
    ["rightWall", wall(2, 0.5)],
    ["sensor", { kind: "fixed", x: 0.25, collider: sensor }],
    ["ball", { kind: "dynamic", x: 0, vx: SPEED, collider: ball }],
  ];
}

async function openCorridor(dim: Dim, sensorHalf: number, options: Options = {}) {
  const world = await openWorld(dim, options);
  for (const [name, body] of corridor(sensorHalf)) world.add(name, body);
  return world;
}

/**
 * The corridor made of actors with the composables. Each step gives what the handles count, what
 * `onEnter` minus `onExit` counted, the contact calls, and the solid events of the hook.
 * `sensor` tells if the sensor was touched, and the last `physics:sensor:changed` state heard.
 */
async function actorRun(dim: Dim, sensorHalf: number, merge?: boolean) {
  const world = await openWorld(dim, { merge });
  const { engine } = world;
  const actors: { name: string; handle: Handle; balance: number; calls: string[] }[] = [];
  /** `isActive` by `entity.colliderId`. With no call yet, a collider is inactive. */
  const states = new Map<string, boolean>();
  const sensor = { occupied: [] as boolean[], active: [] as boolean[], entered: false };
  let sensorKey = "";
  engine.hooks.hook("physics:sensor:changed", (entity, colliderId, { isActive }) => {
    states.set(`${entity}.${colliderId}`, isActive);
    if (`${entity}.${colliderId}` === sensorKey && isActive) sensor.entered = true;
  });
  for (const [name, { kind, x, vx = 0, collider }] of corridor(sensorHalf)) {
    const Actor = defineActor(definePrefab([]), () => {
      dim.declareBody(kind);
      const handle = dim.useCollider({ ...collider, offsetX: x });
      const actor = { name, handle, balance: 0, calls: [] as string[] };
      actors.push(actor);
      handle.onEnter(() => void (actor.balance += 1));
      handle.onExit(() => void (actor.balance -= 1));
      dim.onContact((other) => void actor.calls.push(`start ${world.nameOf(other)}`));
      dim.onContactEnd((other) => void actor.calls.push(`end ${world.nameOf(other)}`));
    });
    await engine.use(Actor._plugin);
    const id = engine.run(() => Actor._plugin.spawn());
    world.names.set(id, name);
    if (name === "sensor") sensorKey = `${id}.${actors.at(-1)?.handle.colliderId}`;
    if (vx !== 0) dim.setSpeed(engine, id, vx);
  }
  const touching: number[][] = [];
  const balance: number[][] = [];
  const calls: string[][][] = [];
  const solid: string[][][] = [];
  for (let index = 0; index < STEPS; index += 1) {
    const step = await world.step();
    touching.push(actors.map((actor) => actor.handle.touching));
    sensor.occupied.push(actors.some((a) => a.name === "sensor" && a.handle.touching > 0));
    sensor.active.push(states.get(sensorKey) ?? false);
    balance.push(actors.map((actor) => actor.balance));
    calls.push(actors.map((actor) => actor.calls.splice(0)));
    solid.push(
      actors.map(({ name }) =>
        step
          .filter(({ names }) => names.includes(name) && !names.includes("sensor"))
          .map(({ names, started }) => {
            const other = names[0] === name ? names[1] : names[0];
            return `${started ? "start" : "end"} ${other}`;
          }),
      ),
    );
  }
  return { touching, balance, calls, solid, sensor };
}

/** Each step of the 2D corridor in `hybrid` mode: the events of both hooks, and `coalesced`. */
async function batchRun(merge?: boolean) {
  const world = await openCorridor(dim2d, MEASURED, { merge, eventMode: "hybrid" });
  const nameAt = (slot: unknown): string =>
    [...world.names].find(([id]) => entityIndex(id) === slot)?.[1] ?? String(slot);
  let batch: Heard[] = [];
  /** Left `undefined` by a step that called no batch hook. */
  let coalesced: boolean | undefined;
  world.engine.hooks.hook("physics:collision:batch", (told) => {
    coalesced = told.coalesced;
    // The events are pooled: copy them here. Their slots are on the internal type only.
    batch = told.events.map((event) => {
      const slots = "slotA" in event && "slotB" in event ? [event.slotA, event.slotB] : [];
      return heardOf(slots.map(nameAt), [event.aColliderId, event.bColliderId], event.started);
    });
  });
  const events: Heard[][] = [];
  const batches: Heard[][] = [];
  const words: (boolean | undefined)[] = [];
  for (let index = 0; index < STEPS; index += 1) {
    batch = [];
    coalesced = undefined;
    events.push(await world.step());
    batches.push(batch);
    words.push(coalesced);
  }
  return { events, batches, words };
}

/** Balls that fall on a floor and on each other, through a sensor. No pair twice in a step. */
async function pile(dim: Dim, merge?: boolean) {
  const world = await openWorld(dim, { merge, gravityY: -10 });
  const normals: string[][] = [];
  let heard: string[] = [];
  world.engine.run(() =>
    dim.onAnyContact((a, b, normal) => {
      heard.push(`${world.nameOf(a)} ${world.nameOf(b)} ${normal.join(" ")}`);
    }),
  );
  const floor = { id: 1, shape: { hw: 10, hh: 0.5 } };
  world.add("floor", { kind: "fixed", x: 0, y: -0.5, collider: floor });
  const zone = { id: 2, shape: { hw: 10, hh: 0.25 }, sensor: true };
  world.add("zone", { kind: "fixed", x: 0, y: 0.75, collider: zone });
  const places = [
    [-2, 1],
    [-1.8, 2.2],
    [0, 1.5],
    [1, 3],
    [1.3, 1],
  ] as const;
  places.forEach(([x, y], index) => {
    const collider = { id: 10 + index, shape: { radius: 0.3 }, restitution: 0.6 };
    world.add(`ball${index}`, { kind: "dynamic", x, y, collider });
  });
  const events: Heard[][] = [];
  for (let index = 0; index < STEPS; index += 1) {
    heard = [];
    events.push(await world.step());
    normals.push(heard);
  }
  return { events, normals };
}

describe.each([dim2d, dim3d])("coalesceEvents, $name", (dim) => {
  it("L1 at most one start and one end per step", async () => {
    for (const preset of PRESETS) {
      const steps = await (await openCorridor(dim, MEASURED, { preset })).run(STEPS);

      const over = steps.filter(repeated).map((step) => step.map(show));
      expect({ preset, over }).toEqual({ preset, over: [] });
      expect(steps.flat().some(({ names }) => names.includes("sensor"))).toBe(true);
    }
  });

  it("L2 false gives every event, merged is the rule", async () => {
    for (const preset of PRESETS) {
      const every = await openCorridor(dim, MEASURED, { preset, merge: false });
      const off = await every.run(STEPS);
      const on = await (await openCorridor(dim, MEASURED, { preset })).run(STEPS);

      expect({ preset, twice: off.some(repeated) }).toEqual({ preset, twice: true });
      expect({ preset, steps: on }).toEqual({ preset, steps: off.map(merged) });
    }
  });

  it("L4 entered and left in one step: start then end", async () => {
    const world = await openCorridor(dim, THIN);

    const step = await world.step();

    expect(step.filter(({ names }) => names.includes("sensor")).map(show)).toEqual([
      "ball.9+sensor.3 start",
      "ball.9+sensor.3 end",
    ]);
  });

  it("L5 touching and handlers agree, on and off", async () => {
    for (const sensorHalf of [THIN, MEASURED]) {
      const on = await actorRun(dim, sensorHalf);
      const off = await actorRun(dim, sensorHalf, false);

      expect({ sensorHalf, touching: on.touching }).toEqual({
        sensorHalf,
        touching: off.touching,
      });
      for (const run of [on, off]) {
        expect({ sensorHalf, balance: run.balance }).toEqual({
          sensorHalf,
          balance: run.touching,
        });
        expect({ sensorHalf, calls: run.calls }).toEqual({ sensorHalf, calls: run.solid });
        // Something was heard: a sensor was entered, and solid contacts were called.
        expect(run.touching.flat()).toContain(1);
        expect(run.calls.flat(2).length).toBeGreaterThan(0);
      }
    }
  });

  it("L5 physics:sensor:changed agrees with touching, on and off", async () => {
    for (const sensorHalf of [THIN, MEASURED]) {
      const on = (await actorRun(dim, sensorHalf)).sensor;
      const off = (await actorRun(dim, sensorHalf, false)).sensor;

      expect({ sensorHalf, active: on.active }).toEqual({ sensorHalf, active: off.active });
      for (const { active, occupied, entered } of [on, off]) {
        expect({ sensorHalf, active }).toEqual({ sensorHalf, active: occupied });
        expect({ sensorHalf, entered }).toEqual({ sensorHalf, entered: true });
      }
    }
  });

  it("L7 the end of a removed collider names its old owner", async () => {
    for (const merge of [undefined, false]) {
      const world = await openWorld(dim, { merge });
      const zone = { id: 7, shape: { hw: 1, hh: 1 }, sensor: true };
      world.add("zone", { kind: "fixed", x: 0, collider: zone });
      const inside = (id: number): Body => ({
        kind: "dynamic",
        x: 0,
        collider: { id, shape: { hw: 0.5, hh: 0.5 } },
      });
      const old = world.add("old", inside(4));
      expect((await world.run(2)).flat().map(show)).toEqual(["old.4+zone.7 start"]);

      world.engine.destroyEntity(old);
      const next = world.add("next", inside(5));
      expect(entityIndex(next)).toBe(entityIndex(old));
      const after = (await world.run(3)).flat().map(show);

      expect({ merge, after: after.sort() }).toEqual({
        merge,
        after: ["next.5+zone.7 start", "old.4+zone.7 end"],
      });
    }
  });

  it("L8 no duplicate: same events, order and normals", async () => {
    const off = await pile(dim, false);
    const on = await pile(dim);

    expect(
      off.events.some((step) => new Set(step.map(({ pair }) => pair)).size < step.length),
    ).toBe(false);
    const kinds = new Set(off.events.flat().map(({ started }) => started));
    expect(kinds).toEqual(new Set([true, false]));
    expect(off.normals.flat().length).toBeGreaterThan(0);
    expect(on).toEqual(off);
  });

  it("L9 two engines keep their own value", async () => {
    // Both orders of creation: the last one made must not give its value to the first.
    for (const values of [
      [undefined, false],
      [false, undefined],
    ]) {
      const worlds = [];
      for (const merge of values) worlds.push(await openCorridor(dim, MEASURED, { merge }));
      const twice = worlds.map(() => false);
      for (let index = 0; index < STEPS; index += 1) {
        for (const [at, world] of worlds.entries()) {
          if (repeated(await world.step())) twice[at] = true;
        }
      }

      expect({ values, twice }).toEqual({ values, twice: values.map((merge) => merge === false) });
    }
  });
});

it("L5 the 2D batch hook gives the merged events", async () => {
  const on = await batchRun();
  const off = await batchRun(false);

  for (const run of [on, off]) expect(run.batches).toEqual(run.events);
  expect(off.batches.some(repeated)).toBe(true);
  expect(on.batches.some(repeated)).toBe(false);
});

it("the 2D batch says coalesced only after a merge", async () => {
  const on = await batchRun();
  const off = await batchRun(false);

  // A step merged an event when `false` holds more of them. A step with no event calls no hook.
  const expected = off.events.map((step, index) =>
    step.length === 0 ? undefined : step.length > (on.events[index]?.length ?? 0),
  );
  expect(on.words).toEqual(expected);
  expect(new Set(expected)).toEqual(new Set([true, false, undefined]));
  expect(new Set(off.words)).toEqual(new Set([false, undefined]));
});
