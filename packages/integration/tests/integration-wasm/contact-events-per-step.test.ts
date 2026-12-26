/**
 * The contact events of one physics step on a real engine, in 2D and 3D. By default a pair of
 * colliders keeps its first event, and the last one when it is of the other kind.
 * `coalesceEvents: false` gives one event per event of Rapier.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { Physics2DPlugin } from "@gwenjs/physics2d";
import { dedupeContactsByPair as dedupe2d } from "@gwenjs/physics2d/helpers/contact";
import { dedupeContactsByPair as dedupe3d, Physics3DPlugin } from "@gwenjs/physics3d";
import type { CollisionContact } from "@gwenjs/physics3d";

interface Collider {
  colliderId: number;
  shape: { radius: number } | { hw: number; hh: number };
  offsetX?: number;
  restitution?: number;
  isSensor?: boolean;
}

interface Body {
  kind: "fixed" | "dynamic";
  x: number;
  y?: number;
  vx?: number;
  colliders: Collider[];
}

interface Options {
  gravityY?: number;
  coalesceEvents?: boolean;
}

interface Service {
  add(entity: EntityId, body: Body): void;
  dedupe(): string[];
}

interface Dim {
  name: string;
  variant: "physics2d" | "physics3d";
  /** What `dedupeContactsByPair` keeps of the crossing step. 2D knows the collider ids only. */
  kept: string[];
  install(
    engine: GwenEngine,
    options: Options,
    label: (contact: CollisionContact) => string,
  ): Promise<Service>;
}

/** One event, the two sides of its pair in a fixed order. */
const line = (sides: unknown[], started: boolean): string =>
  `${sides.map(String).sort().join("+")} ${started ? "start" : "end"}`;

const dim2d: Dim = {
  name: "2D",
  variant: "physics2d",
  kept: ["3+9 end", "3+9 start"],
  async install(engine, { gravityY = 0, ...options }) {
    await engine.use(
      Physics2DPlugin({
        ...options,
        gravity: { x: 0, y: gravityY },
        maxEntities: 16,
        pixelsPerMeter: 1,
        qualityPreset: "medium",
      }),
    );
    const physics = engine.inject("physics2d");
    return {
      add(entity, { kind, x, y = 0, vx = 0, colliders }) {
        const initialVelocity = { vx, vy: 0 };
        physics.addRigidBody(entity, kind, x, y, { mass: 1, linearDamping: 0, initialVelocity });
        for (const { shape, ...collider } of colliders) {
          const opts = { ...collider, friction: 0 };
          if ("radius" in shape) physics.addBallCollider(entity, shape.radius, opts);
          else physics.addBoxCollider(entity, shape.hw, shape.hh, opts);
        }
      },
      dedupe: () =>
        dedupe2d(physics.getCollisionEventsBatch().events).map((event) =>
          line([event.aColliderId, event.bColliderId], event.started),
        ),
    };
  },
};

const dim3d: Dim = {
  name: "3D",
  variant: "physics3d",
  kept: ["ball.9+sensor.3 end", "ball.9+sensor.3 start"],
  async install(engine, { gravityY = 0, ...options }, label) {
    await engine.use(
      Physics3DPlugin({
        ...options,
        gravity: { x: 0, y: gravityY, z: 0 },
        maxEntities: 16,
        qualityPreset: "medium",
      }),
    );
    const physics = engine.inject("physics3d");
    return {
      add(entity, { kind, x, y = 0, vx = 0, colliders }) {
        physics.createBody(entity, {
          kind,
          initialPosition: { x, y, z: 0 },
          initialLinearVelocity: { x: vx, y: 0, z: 0 },
          mass: 1,
          linearDamping: 0,
        });
        for (const { shape, ...collider } of colliders) {
          physics.addCollider(entity, {
            ...collider,
            friction: 0,
            shape:
              "radius" in shape
                ? { type: "sphere", radius: shape.radius }
                : { type: "box", halfX: shape.hw, halfY: shape.hh, halfZ: 5 },
          });
        }
      },
      dedupe: () => dedupe3d(physics.getCollisionContacts()).map(label),
    };
  },
};

const MET_AND_PARTED = [["left.1+right.2 start"], ["left.1+right.2 end"]];

const CROSSED = ["ball.9+sensor.3 end", "ball.9+sensor.3 start", "ball.9+sensor.3 end"];

/** The same step, merged: the last event is of the same kind as the first. */
const MERGED = ["ball.9+sensor.3 end"];

describe.each([dim2d, dim3d])("contact events of one step, $name", (dim) => {
  const handles: RealEngineHandle[] = [];
  afterEach(async () => {
    for (const handle of handles) await handle.dispose();
    handles.length = 0;
  });

  async function openWorld(options: Options = {}) {
    const handle = await createRealEngine({ variant: dim.variant, maxEntities: 16 });
    handles.push(handle);
    const names = new Map<EntityId, string>();
    const side = (entity: EntityId, colliderId: number | undefined): string =>
      `${names.get(entity)}.${colliderId}`;
    const label = (c: CollisionContact): string =>
      line([side(c.entityA, c.aColliderId), side(c.entityB, c.bColliderId)], c.started);
    const service = await dim.install(handle.engine, options, label);
    /** The events of each call of the hook. A step without contact makes no call. */
    const calls: string[][] = [];
    handle.engine.hooks.hook("physics:collision", (contacts) => {
      calls.push(contacts.map(label));
    });
    return {
      calls,
      dedupe: () => service.dedupe(),
      advance: (steps: number) => handle.advance(steps, 1 / 60),
      add(name: string, body: Body): void {
        const entity = handle.engine.createEntity();
        names.set(entity, name);
        service.add(entity, body);
      },
    };
  }

  async function meetAndPart(options?: Options): Promise<string[][]> {
    const world = await openWorld(options);
    const ball = (name: string, colliderId: number, x: number, vx: number): void => {
      const collider = { colliderId, shape: { radius: 0.2 }, restitution: 1 };
      world.add(name, { kind: "dynamic", x, vx, colliders: [collider] });
    };
    ball("left", 1, -1, 5);
    ball("right", 2, 1, -5);
    await world.advance(60);
    return world.calls;
  }

  /** A very fast ball between two walls. `step` holds the calls of the third step. */
  async function crossSensor(options?: Options) {
    const world = await openWorld(options);
    const fixed = (name: string, x: number, collider: Collider): void => {
      world.add(name, { kind: "fixed", x, colliders: [collider] });
    };
    const wall = { shape: { hw: 0.05, hh: 5 }, restitution: 1 };
    fixed("leftWall", -0.5, { ...wall, colliderId: 1 });
    fixed("rightWall", 0.5, { ...wall, colliderId: 2 });
    fixed("sensor", 0.25, { colliderId: 3, shape: { hw: 0.02, hh: 5 }, isSensor: true });
    const ball = { colliderId: 9, shape: { radius: 0.1 }, restitution: 1 };
    world.add("ball", { kind: "dynamic", x: 0, vx: 220, colliders: [ball] });
    await world.advance(2);
    const earlier = world.calls.length;
    await world.advance(1);
    return { world, step: world.calls.slice(earlier) };
  }

  it("two balls give one start, then one end", async () => {
    expect(await meetAndPart()).toEqual(MET_AND_PARTED);
  });

  it("a body with two colliders gives one start per collider", async () => {
    const world = await openWorld({ gravityY: -9.81 });
    const ground = { colliderId: 3, shape: { hw: 40, hh: 0.5 } };
    world.add("ground", { kind: "fixed", x: 0, y: -0.5, colliders: [ground] });
    const foot = (colliderId: number, offsetX: number): Collider => ({
      colliderId,
      offsetX,
      shape: { radius: 0.2 },
    });
    world.add("body", { kind: "dynamic", x: 0, y: 2, colliders: [foot(1, -0.5), foot(2, 0.5)] });

    await world.advance(120);

    expect(world.calls.flat().sort()).toEqual(["body.1+ground.3 start", "body.2+ground.3 start"]);
  });

  it("a very fast ball can cross a sensor more than once in one step, and every event is given", async () => {
    const step = async (options?: Options) => (await crossSensor(options)).step;

    expect({
      off: await step({ coalesceEvents: false }),
      on: await step({ coalesceEvents: true }),
      leftOut: await step(),
    }).toEqual({ off: [CROSSED], on: [MERGED], leftOut: [MERGED] });
  });

  it("dedupeContactsByPair keeps the first of each kind, so its last event says started", async () => {
    const { world } = await crossSensor({ coalesceEvents: false });

    expect(world.dedupe()).toEqual(dim.kept);
  });

  it("coalesceEvents true, false or left out gives the same events", async () => {
    // A step with no pair twice: nothing to merge.
    expect({
      on: await meetAndPart({ coalesceEvents: true }),
      off: await meetAndPart({ coalesceEvents: false }),
      leftOut: await meetAndPart(),
    }).toEqual({ on: MET_AND_PARTED, off: MET_AND_PARTED, leftOut: MET_AND_PARTED });
  });
});
