/**
 * `castShape` through the public entry `@gwenjs/physics2d`. Real WASM, 60 Hz, no gravity, one
 * world unit per metre unless a case says otherwise. `vitest.wasm.config.ts` runs each case twice:
 * `__GWEN_DEV__` true, then false.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";

const STEP = 1 / 60;
const ORIGIN = { x: 0, y: 0 };
const RIGHT = { x: 1, y: 0 };
const DOWN = { x: 0, y: 1 };
const BALL: physics2d.QueryShape = { type: "sphere", radius: 1 };
const Groups = physics2d.defineCollisions({ ground: [], wall: [] });

const Marker = defineComponent({
  name: "ShapeCastMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

let handle: RealEngineHandle;

beforeEach(async () => {
  handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
});

afterEach(async () => {
  await handle.dispose();
});

/** Read through the namespace: without the function a case fails here, not on the import. */
function shapes() {
  expect(typeof physics2d.castShape).toBe("function");
  return physics2d;
}

async function openWorld(config: physics2d.Physics2DConfig = {}) {
  const { engine } = handle;
  await engine.use(
    physics2d.Physics2DPlugin({
      maxEntities: 64,
      pixelsPerMeter: 1,
      gravity: { x: 0, y: 0 },
      layers: { ground: 0, wall: 1 },
      ...config,
    }),
  );
  const physics = engine.inject("physics2d");
  /** A fixed box of half extents (hw, hh). */
  const box = (
    x: number,
    y: number,
    hw: number,
    hh: number,
    options: physics2d.ColliderOptions = {},
  ) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, y);
    physics.addBoxCollider(id, hw, hh, options);
    return id;
  };
  const step = () => handle.advance(1, STEP);
  return { engine, physics, box, step };
}

/** To 3 decimals, with no negative zero: the answer is `f32`. */
const round = (value: number) => Math.round(value * 1000) / 1000 + 0;
/** To 2 decimals: the point of a shape on a flat face is some thousandths off. */
const near = (value: number) => Math.round(value * 100) / 100 + 0;

/** The whole answer, copied. */
function read(answer: physics2d.RaycastResult) {
  return {
    hit: answer.hit,
    entity: answer.entity,
    colliderId: answer.colliderId,
    distance: round(answer.distance),
    normal: [round(answer.normal.x), round(answer.normal.y)],
    point: [near(answer.point.x), near(answer.point.y)],
  };
}

const MISS = {
  hit: false,
  entity: undefined,
  colliderId: undefined,
  distance: 0,
  normal: [0, 0],
  point: [0, 0],
};

function hitOf(
  entity: EntityId | undefined,
  colliderId: number | undefined,
  distance: number,
  normal: readonly [number, number],
  point: readonly [number, number],
) {
  return { hit: true, entity, colliderId, distance, normal: [...normal], point: [...point] };
}

function codeOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    if (typeof error === "object" && error !== null && "code" in error) return error.code;
    return error;
  }
  return "nothing thrown";
}

describe("physics2d shape cast (real wasm)", () => {
  it("box swept to a wall", async () => {
    const { castShape, castRay } = shapes();
    const { engine, physics, step } = await openWorld();
    // A round post beside the ray: only the corner of the box reaches it.
    const post = engine.createEntity();
    physics.addRigidBody(post, "fixed", 10, 1.5);
    physics.addBallCollider(post, 1, { colliderId: 7 });
    await step();

    const ray = { origin: ORIGIN, direction: { x: 20, y: 0 }, maxDist: 20 };
    const swept: physics2d.CastShapeOpts = { ...ray, shape: { type: "box", w: 2, h: 2 } };
    expect(castRay(physics, ray).hit).toBe(false);

    const expected = hitOf(post, 7, 8.134, [-0.866, -0.5], [9.13, 1]);
    expect(read(castShape(physics, swept))).toEqual(expected);
    const out = castRay(physics, ray);
    const { normal, point } = out;
    const answer = castShape(physics, swept, out);
    expect(answer).toBe(out);
    expect(answer.normal).toBe(normal);
    expect(answer.point).toBe(point);
    expect(read(answer)).toEqual(expected);
  });

  it("each kind and size", async () => {
    const { castShape } = shapes();
    const { physics, box, step } = await openWorld();
    box(10, 0, 1, 15); // left face at x = 9
    box(0, 20, 5, 1); // top face at y = 19
    await step();

    const block: physics2d.QueryShape = { type: "box", w: 4, h: 2 };
    const capsule = (height: number): physics2d.QueryShape => ({
      type: "capsule",
      radius: 1,
      height,
    });
    // Shape, angle, then the distance to the right wall and to the floor.
    const cases: ReadonlyArray<
      readonly [physics2d.QueryShape, number | undefined, number, number]
    > = [
      [block, undefined, 7, 18],
      [block, Math.PI / 2, 8, 17],
      [{ type: "box", w: 2, h: 2 }, Math.PI / 4, 7.586, 17.586],
      [{ type: "sphere", radius: 1.5 }, undefined, 7.5, 17.5],
      [capsule(6), undefined, 8, 16],
      [capsule(6), Math.PI / 2, 6, 18],
      [capsule(1), undefined, 8, 18],
      [capsule(0), undefined, 8, 18],
      [capsule(-6), undefined, 8, 18],
    ];
    const distance = (shape: physics2d.QueryShape, angle: number | undefined, down: boolean) =>
      round(
        castShape(physics, { shape, angle, origin: ORIGIN, direction: down ? DOWN : RIGHT })
          .distance,
      );

    expect(
      cases.map(([shape, angle]) => [distance(shape, angle, false), distance(shape, angle, true)]),
    ).toEqual(cases.map(([, , right, floor]) => [right, floor]));
  });

  it("cast filters and miss", async () => {
    const { castShape } = shapes();
    const { engine, physics, box, step } = await openWorld();
    const Self = defineActor(
      "shape-cast-self",
      definePrefab([{ def: Marker, defaults: { v: 0 } }]),
      () => {
        physics2d.useKinematicBody({ initialPosition: ORIGIN });
        physics2d.useBoxCollider({ w: 1, h: 1 });
      },
    );
    await engine.use(Self._plugin);
    const self = Self._plugin.spawn();
    const first = box(10, 0, 1, 1, { group: Groups.wall, colliderId: 1 });
    const far = box(20, 0, 1, 1, { group: Groups.ground, colliderId: 2 });
    await step();

    const cast = (options: Partial<physics2d.CastShapeOpts>, out?: physics2d.RaycastResult) =>
      castShape(physics, { shape: BALL, origin: ORIGIN, direction: RIGHT, ...options }, out);
    const atNear = hitOf(first, 1, 8, [-1, 0], [9, 0]);
    const atFar = hitOf(far, 2, 18, [-1, 0], [19, 0]);
    expect(read(cast({})).entity).toBe(self);
    expect(read(cast({ ignore: self }))).toEqual(atNear);
    for (const groups of [Groups.ground, [Groups.ground]]) {
      expect(read(cast({ ignore: self, groups }))).toEqual(atFar);
    }

    const out = cast({ ignore: self });
    expect(read(cast({ direction: DOWN, ignore: self }, out))).toEqual(MISS);
    cast({ ignore: self }, out);
    expect(read(cast({ groups: [] }, out))).toEqual(MISS);
  });

  it("touching at the start", async () => {
    const { castShape } = shapes();
    const { physics, box, step } = await openWorld();
    const wall = box(2, 5, 1, 1, { colliderId: 7 });
    await step();

    // The ball of radius 1 touches the face at x = 1, then overlaps the box.
    for (const x of [0, 1.5]) {
      for (const direction of [RIGHT, { x: -1, y: 0 }]) {
        const answer = castShape(physics, { shape: BALL, origin: { x, y: 5 }, direction });
        expect(read(answer)).toEqual(hitOf(wall, 7, 0, [0, 0], [x, 5]));
      }
    }
  });

  it("a getter that casts another shape", async () => {
    const { castShape } = shapes();
    const { physics, box, step } = await openWorld();
    box(10, 0, 1, 15); // left face at x = 9
    await step();

    // A ball of radius 3 stops at 6, a shape of half width 1 at 8.
    const big: physics2d.QueryShape = { type: "sphere", radius: 3 };
    /** Casts the big ball, then gives `value`: a getter that aims with a cast of its own. */
    const after = (value: number) => {
      castShape(physics, { shape: big, origin: ORIGIN, direction: RIGHT });
      return value;
    };
    const good: physics2d.CastShapeOpts = { shape: BALL, origin: ORIGIN, direction: RIGHT };
    const getters: readonly physics2d.CastShapeOpts[] = [
      {
        ...good,
        origin: {
          get x() {
            return after(0);
          },
          y: 0,
        },
      },
      {
        ...good,
        direction: {
          get x() {
            return after(1);
          },
          y: 0,
        },
      },
      {
        shape: BALL,
        origin: ORIGIN,
        direction: RIGHT,
        get maxDist() {
          return after(100);
        },
      },
      {
        ...good,
        shape: {
          type: "box",
          w: 2,
          get h() {
            return after(2);
          },
        },
      },
    ];

    expect(getters.map((options) => round(castShape(physics, options).distance))).toEqual([
      8, 8, 8, 8,
    ]);
  });

  it("shape cast max distance", async () => {
    const { castShape } = shapes();
    const { physics, box, step } = await openWorld({ pixelsPerMeter: 50 });
    const within = box(5019, 0, 10, 10);
    box(0, 5021, 10, 10);
    await step();

    const shape: physics2d.QueryShape = { type: "sphere", radius: 10 };
    const cast = (direction: { x: number; y: number }, maxDist?: number) =>
      castShape(physics, { shape, origin: ORIGIN, direction, maxDist });
    const reaching = cast(RIGHT);
    expect([reaching.entity, round(reaching.distance)]).toEqual([within, 4999]);
    expect(cast(DOWN).hit).toBe(false);
    expect(cast(RIGHT, reaching.distance).entity).toBe(within);
    expect(cast(RIGHT, reaching.distance - 0.01).hit).toBe(false);
  });

  it("bad shape cast", async () => {
    const { castShape } = shapes();
    const { physics, box, step } = await openWorld();
    const wall = box(10, 0, 1, 1, { colliderId: 7 });
    await step();

    const good: physics2d.CastShapeOpts = { shape: BALL, origin: ORIGIN, direction: RIGHT };
    const nan = Number.NaN;
    const sizes: readonly physics2d.QueryShape[] = [
      { type: "box", w: -1, h: 1 },
      { type: "box", w: 1, h: nan },
      { type: "sphere", radius: -1 },
      { type: "sphere", radius: nan },
      { type: "capsule", radius: -1, height: 4 },
      { type: "capsule", radius: 1, height: nan },
    ];
    const bad: ReadonlyArray<readonly [Partial<physics2d.CastShapeOpts>, string]> = [
      ...sizes.map((shape) => [{ shape }, "PHYSICS2D:INVALID_COLLIDER"] as const),
      [{ direction: { x: 0, y: 0 } }, "PHYSICS2D:INVALID_QUERY"],
      [{ direction: { x: nan, y: 0 } }, "PHYSICS2D:INVALID_QUERY"],
      [{ origin: { x: nan, y: 0 } }, "PHYSICS2D:INVALID_QUERY"],
      [{ angle: nan }, "PHYSICS2D:INVALID_QUERY"],
      [{ maxDist: -1 }, "PHYSICS2D:INVALID_QUERY"],
    ];

    expect(
      bad.map(([options]) => codeOf(() => castShape(physics, { ...good, ...options }))),
    ).toEqual(bad.map(([, code]) => code));
    expect(read(castShape(physics, good))).toEqual(hitOf(wall, 7, 8, [-1, 0], [9, 0]));
  });
});
