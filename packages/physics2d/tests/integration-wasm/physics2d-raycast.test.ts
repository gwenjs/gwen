/**
 * `castRay` through the public entry `@gwenjs/physics2d`. Real WASM, 60 Hz, no
 * gravity, one world unit per metre unless a case says otherwise. `vitest.wasm.config.ts` runs
 * each case twice: `__GWEN_DEV__` true, then false.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";

const STEP = 1 / 60;
const ORIGIN = { x: 0, y: 0 };
const RIGHT = { x: 1, y: 0 };
const INVALID_QUERY = "PHYSICS2D:INVALID_QUERY";

const Marker = defineComponent({
  name: "RaycastMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

/** Read through the namespace: without the function a case fails here, not on the import. */
function rays() {
  expect(typeof physics2d.castRay).toBe("function");
  return physics2d;
}

async function openWorld(config: physics2d.Physics2DConfig = {}) {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  opened.push(handle);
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
  const step = (frames = 1) => handle.advance(frames, STEP);
  return { handle, engine, physics, box, step };
}

/** To 3 decimals, with no negative zero: the answer is `f32`. */
const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** The whole answer, copied. */
function read(ray: physics2d.RaycastResult) {
  return {
    hit: ray.hit,
    entity: ray.entity,
    colliderId: ray.colliderId,
    distance: round(ray.distance),
    normal: [round(ray.normal.x), round(ray.normal.y)],
    point: [round(ray.point.x), round(ray.point.y)],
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

describe("physics2d ray cast (real wasm)", () => {
  it("a wall between actors", async () => {
    const { castRay } = rays();
    const world = await openWorld();
    const { engine, physics, step } = world;
    const Runner = defineActor(
      "ray-runner",
      definePrefab([{ def: Marker, defaults: { v: 0 } }]),
      (at: { x: number; y: number }) => {
        physics2d.useKinematicBody({ initialPosition: at });
        physics2d.useBoxCollider({ w: 1, h: 1 });
      },
    );
    await engine.use(Runner._plugin);
    const from = Runner._plugin.spawn({ x: 0, y: 0 });
    Runner._plugin.spawn({ x: 20, y: 0 });
    const wall = world.box(10, 0, 1, 5, { colliderId: 7 });
    const bare = world.box(0, 10, 5, 1);
    await step();

    const expected = hitOf(wall, 7, 9, [-1, 0], [9, 0]);
    const options = { origin: ORIGIN, direction: { x: 20, y: 0 }, maxDist: 20, ignore: from };
    const out = castRay(physics, options);
    expect(read(out)).toEqual(expected);

    const { normal, point } = out;
    const down = { origin: ORIGIN, direction: { x: 0, y: 1 }, maxDist: 20, ignore: from };
    const again = castRay(physics, down, out);
    expect(again).toBe(out);
    expect(again.normal).toBe(normal);
    expect(again.point).toBe(point);
    expect(read(again)).toEqual(hitOf(bare, undefined, 9, [0, -1], [0, 9]));
  });

  it("groups leaves out a wall", async () => {
    const { castRay } = rays();
    const world = await openWorld();
    const { physics, step } = world;
    const near = world.box(10, 0, 1, 1, { layer: "wall", colliderId: 1 });
    const far = world.box(20, 0, 1, 1, { layer: "ground", colliderId: 2 });
    const cases: ReadonlyArray<readonly [number | string | string[] | undefined, EntityId]> = [
      [undefined, near],
      ["ground", far],
      [["ground"], far],
      [1, far],
      [["ground", "wall"], near],
    ];
    await step();

    const cast = (groups: number | string | string[] | undefined) =>
      castRay(physics, { origin: ORIGIN, direction: RIGHT, groups });
    const hit = (entity: EntityId) =>
      entity === near ? hitOf(near, 1, 9, [-1, 0], [9, 0]) : hitOf(far, 2, 19, [-1, 0], [19, 0]);
    expect(cases.map(([groups]) => read(cast(groups)))).toEqual(
      cases.map(([, entity]) => hit(entity)),
    );
    expect(codeOf(() => cast(["ground", "no"]))).toBe("PHYSICS2D:UNKNOWN_LAYER");
  });

  it("ignore skips a live body", async () => {
    const { castRay } = rays();
    const world = await openWorld();
    const { engine, physics, step } = world;
    const self = world.box(0, 0, 0.5, 0.5);
    const wall = world.box(10, 0, 1, 1);
    const dead = world.box(0, 30, 1, 1);
    engine.destroyEntity(dead);
    const bodiless = engine.createEntity();
    const old = engine.createEntity();
    engine.destroyEntity(old);
    const reused = world.box(0, 40, 0.5, 0.5);
    expect(entityIndex(reused)).toBe(entityIndex(old));

    let inFactory: EntityId | undefined;
    const Self = defineActor(
      "ray-self",
      definePrefab([{ def: Marker, defaults: { v: 0 } }]),
      () => {
        physics2d.useKinematicBody({ initialPosition: { x: 0, y: 20 } });
        physics2d.useBoxCollider({ w: 1, h: 1 });
        inFactory = useEntityId("castRay");
        castRay(physics, { origin: { x: 0, y: 20 }, direction: RIGHT, ignore: inFactory });
      },
    );
    await engine.use(Self._plugin);
    Self._plugin.spawn();
    const behind = world.box(10, 20, 1, 1);
    await step();

    const cast = (y: number, ignore?: EntityId) => {
      const answer = castRay(physics, { origin: { x: 0, y }, direction: RIGHT, ignore });
      return [answer.entity, answer.distance];
    };
    expect(cast(0)).toEqual([self, 0]);
    expect(cast(0, self)).toEqual([wall, 9]);
    expect(cast(0, dead)).toEqual([self, 0]);
    expect(cast(0, bodiless)).toEqual([self, 0]);
    expect(cast(40, old)).toEqual([reused, 0]);
    expect(cast(20, inFactory)).toEqual([behind, 9]);
  });

  it("solid from inside", async () => {
    const { castRay } = rays();
    const world = await openWorld();
    const { physics, step } = world;
    const around = world.box(0, 0, 2, 2);
    const origin = { x: 1, y: 0 };
    await step();

    const inside = hitOf(around, undefined, 0, [0, 0], [1, 0]);
    const farSide = hitOf(around, undefined, 1, [1, 0], [2, 0]);
    expect(
      [undefined, true, false].map((solid) =>
        read(castRay(physics, { origin, direction: RIGHT, solid })),
      ),
    ).toEqual([inside, inside, farSide]);
  });

  it("miss and bad query", async () => {
    const { castRay } = rays();
    const world = await openWorld();
    const { physics, step } = world;
    const wall = world.box(10, 0, 1, 1, { colliderId: 7 });
    await step();
    const out = castRay(physics, { origin: ORIGIN, direction: RIGHT });
    expect(read(out)).toEqual(hitOf(wall, 7, 9, [-1, 0], [9, 0]));

    castRay(physics, { origin: { x: 0, y: 100 }, direction: RIGHT }, out);
    expect(read(out)).toEqual(MISS);

    for (const bad of [
      { origin: ORIGIN, direction: { x: 0, y: 0 } },
      { origin: { x: Number.NaN, y: 0 }, direction: RIGHT },
      { origin: ORIGIN, direction: RIGHT, maxDist: -1 },
    ]) {
      expect(codeOf(() => castRay(physics, bad))).toBe(INVALID_QUERY);
    }
  });

  it("chunk and destroyed", async () => {
    const { castRay } = rays();
    const world = await openWorld();
    const { engine, physics, step } = world;
    const map = physics2d.buildTilemapPhysicsChunks({
      tiles: [1],
      mapWidthTiles: 1,
      mapHeightTiles: 1,
      tileSizePx: 2,
    });
    const chunk = map.chunks[0];
    if (chunk === undefined) throw new Error("expected one chunk");
    physics.loadTilemapPhysicsChunk(chunk, 9, -1);
    const wall = world.box(0, 10, 1, 1);
    await step();

    const answer = castRay(physics, { origin: ORIGIN, direction: RIGHT });
    expect([answer.hit, answer.entity, answer.distance]).toEqual([true, undefined, 9]);
    const up = { origin: ORIGIN, direction: { x: 0, y: 1 } };
    expect(castRay(physics, up).entity).toBe(wall);
    engine.destroyEntity(wall);
    expect(read(castRay(physics, up))).toEqual(MISS);
    // The next body takes the slot, at the same place, with no step: neither id is given.
    const next = world.box(0, 10, 1, 1);
    expect(entityIndex(next)).toBe(entityIndex(wall));
    expect(castRay(physics, up).entity).toBeUndefined();
  });

  it("default 100 metres", async () => {
    const { castRay } = rays();
    const world = await openWorld({ pixelsPerMeter: 50 });
    const { physics, step } = world;
    const within = world.box(5009, 0, 10, 10);
    world.box(0, 5011, 10, 10);
    const down = { x: 0, y: 1 };
    await step();

    const reaching = castRay(physics, { origin: ORIGIN, direction: RIGHT });
    expect([reaching.entity, round(reaching.distance)]).toEqual([within, 4999]);
    expect(castRay(physics, { origin: ORIGIN, direction: down }).hit).toBe(false);
  });

  it("memory growth", async () => {
    const { castRay } = rays();
    const world = await openWorld();
    const { handle, physics, step } = world;
    const wall = world.box(10, 0, 1, 1, { colliderId: 7 });
    const high = world.box(0, 30, 1, 1, { colliderId: 8 });
    await step();
    const out = castRay(physics, { origin: ORIGIN, direction: RIGHT });
    expect(read(out)).toEqual(hitOf(wall, 7, 9, [-1, 0], [9, 0]));

    const memory = handle.bridge.getLinearMemory();
    if (memory === null) throw new Error("physics2d wasm did not export memory");
    memory.grow(1);
    castRay(physics, { origin: ORIGIN, direction: { x: 0, y: 1 } }, out);
    expect(read(out)).toEqual(hitOf(high, 8, 29, [0, -1], [0, 29]));
    castRay(physics, { origin: { x: 1, y: 0 }, direction: RIGHT }, out);
    expect(read(out)).toEqual(hitOf(wall, 7, 8, [-1, 0], [9, 0]));
  });
});
