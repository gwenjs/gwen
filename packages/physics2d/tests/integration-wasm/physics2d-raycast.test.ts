/**
 * `castRay` and `useRaycast` through the public entry `@gwenjs/physics2d`. Real WASM, 60 Hz, no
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

/** Read through the namespace: without the functions a case fails here, not on the import. */
function rays() {
  const found = { castRay: typeof physics2d.castRay, useRaycast: typeof physics2d.useRaycast };
  expect(found).toEqual({ castRay: "function", useRaycast: "function" });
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
  const errors: string[] = [];
  engine.hooks.hook("engine:error", (error) => void errors.push(error.code));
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
  return { handle, engine, physics, box, step, errors };
}

/** To 3 decimals, with no negative zero: the answer is `f32`. */
const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** The whole answer, copied. */
function read(ray: physics2d.RaycastHandle) {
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
    const { castRay, useRaycast } = rays();
    const world = await openWorld();
    const { engine, physics, step } = world;
    const handles: physics2d.UseRaycastHandle[] = [];
    const Runner = defineActor(
      "ray-runner",
      definePrefab([{ def: Marker, defaults: { v: 0 } }]),
      (at: { x: number; y: number }) => {
        physics2d.useKinematicBody({ initialPosition: at });
        physics2d.useBoxCollider({ w: 1, h: 1 });
        if (at.x === 0) {
          handles.push(
            useRaycast({ direction: RIGHT, maxDist: 20, ignore: useEntityId("useRaycast") }),
          );
        }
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
    expect(handles.map(read)).toEqual([expected]);

    const { normal, point } = out;
    const down = { origin: ORIGIN, direction: { x: 0, y: 1 }, maxDist: 20, ignore: from };
    const again = castRay(physics, down, out);
    expect(again).toBe(out);
    expect(again.normal).toBe(normal);
    expect(again.point).toBe(point);
    expect(read(again)).toEqual(hitOf(bare, undefined, 9, [0, -1], [0, 9]));
  });

  it("groups leaves out a wall", async () => {
    const { castRay, useRaycast } = rays();
    const world = await openWorld();
    const { engine, physics, step } = world;
    const near = world.box(10, 0, 1, 1, { layer: "wall", colliderId: 1 });
    const far = world.box(20, 0, 1, 1, { layer: "ground", colliderId: 2 });
    const cases: ReadonlyArray<readonly [number | string | string[] | undefined, EntityId]> = [
      [undefined, near],
      ["ground", far],
      [["ground"], far],
      [1, far],
      [["ground", "wall"], near],
    ];
    const handles = cases.map(([groups]) =>
      engine.run(() => useRaycast({ direction: RIGHT, groups })),
    );
    await step();

    const hit = (entity: EntityId) =>
      entity === near
        ? hitOf(near, 1, 9, [-1, 0], [9, 0])
        : hitOf(far, 2, 19, [-1, 0], [19, 0]);
    const expected = cases.map(([, entity]) => hit(entity));
    expect(handles.map(read)).toEqual(expected);
    expect(
      cases.map(([groups]) =>
        read(castRay(physics, { origin: ORIGIN, direction: RIGHT, groups })),
      ),
    ).toEqual(expected);
    expect(
      codeOf(() => engine.run(() => useRaycast({ direction: RIGHT, groups: ["ground", "no"] }))),
    ).toBe("PHYSICS2D:UNKNOWN_LAYER");
  });

  it("ignore skips a live body", async () => {
    const { castRay, useRaycast } = rays();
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
    let factoryRay: physics2d.UseRaycastHandle | undefined;
    const Self = defineActor(
      "ray-self",
      definePrefab([{ def: Marker, defaults: { v: 0 } }]),
      () => {
        physics2d.useKinematicBody({ initialPosition: { x: 0, y: 20 } });
        physics2d.useBoxCollider({ w: 1, h: 1 });
        inFactory = useEntityId("useRaycast");
        const origin = { x: 0, y: 20 };
        castRay(physics, { origin, direction: RIGHT, ignore: inFactory });
        factoryRay = useRaycast({ origin: () => origin, direction: RIGHT, ignore: inFactory });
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
    expect(factoryRay && [factoryRay.entity, factoryRay.distance]).toEqual([behind, 9]);
  });

  it("solid from inside", async () => {
    const { castRay, useRaycast } = rays();
    const world = await openWorld();
    const { engine, physics, step } = world;
    const around = world.box(0, 0, 2, 2);
    const origin = { x: 1, y: 0 };
    const handles = [undefined, true, false].map((solid) =>
      engine.run(() => useRaycast({ origin: () => origin, direction: RIGHT, solid })),
    );
    await step();

    const inside = hitOf(around, undefined, 0, [0, 0], [1, 0]);
    const farSide = hitOf(around, undefined, 1, [1, 0], [2, 0]);
    expect(handles.map(read)).toEqual([inside, inside, farSide]);
    expect(
      [undefined, true, false].map((solid) =>
        read(castRay(physics, { origin, direction: RIGHT, solid })),
      ),
    ).toEqual([inside, inside, farSide]);
  });

  it("miss and bad query", async () => {
    const { castRay, useRaycast } = rays();
    const world = await openWorld();
    const { engine, physics, step, errors } = world;
    const wall = world.box(10, 0, 1, 1, { colliderId: 7 });
    const at = { x: 0, y: 0 };
    const ray = engine.run(() => useRaycast({ origin: () => at, direction: RIGHT }));
    await step();
    const hit = hitOf(wall, 7, 9, [-1, 0], [9, 0]);
    const out = castRay(physics, { origin: at, direction: RIGHT });
    expect([read(out), read(ray)]).toEqual([hit, hit]);

    at.y = 100;
    await step();
    castRay(physics, { origin: at, direction: RIGHT }, out);
    expect([read(out), read(ray)]).toEqual([MISS, MISS]);

    for (const bad of [
      { origin: ORIGIN, direction: { x: 0, y: 0 } },
      { origin: { x: Number.NaN, y: 0 }, direction: RIGHT },
      { origin: ORIGIN, direction: RIGHT, maxDist: -1 },
    ]) {
      expect(codeOf(() => castRay(physics, bad))).toBe(INVALID_QUERY);
    }
    expect(errors).toEqual([]);

    at.y = 0;
    await step();
    expect(read(ray)).toEqual(hit);
    at.x = Number.NaN;
    await step();
    expect(errors).toEqual([INVALID_QUERY]);
    expect(read(ray)).toEqual(MISS);
    at.x = 0;
    await step();
    expect(read(ray)).toEqual(hit);
  });

  it("chunk and destroyed", async () => {
    const { castRay, useRaycast } = rays();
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
    const ray = engine.run(() => useRaycast({ direction: RIGHT }));
    await step();

    for (const answer of [castRay(physics, { origin: ORIGIN, direction: RIGHT }), ray]) {
      expect([answer.hit, answer.entity, answer.distance]).toEqual([true, undefined, 9]);
    }
    const up = { origin: ORIGIN, direction: { x: 0, y: 1 } };
    expect(castRay(physics, up).entity).toBe(wall);
    engine.destroyEntity(wall);
    expect(read(castRay(physics, up))).toEqual(MISS);
    // The next body takes the slot, at the same place, with no step: still not an answer.
    const next = world.box(0, 10, 1, 1);
    expect(entityIndex(next)).toBe(entityIndex(wall));
    expect(read(castRay(physics, up))).toEqual(MISS);
  });

  it("default 100 metres", async () => {
    const { castRay, useRaycast } = rays();
    const world = await openWorld({ pixelsPerMeter: 50 });
    const { engine, physics, step } = world;
    const within = world.box(5009, 0, 10, 10);
    world.box(0, 5011, 10, 10);
    const down = { x: 0, y: 1 };
    const handles = [RIGHT, down].map((direction) =>
      engine.run(() => useRaycast({ direction })),
    );
    await step();

    const answers = [RIGHT, down].map((direction) =>
      castRay(physics, { origin: ORIGIN, direction }),
    );
    for (const [reaching, short] of [answers, handles]) {
      expect([reaching?.entity, round(reaching?.distance ?? 0)]).toEqual([within, 4999]);
      expect(short?.hit).toBe(false);
    }
  });

  it("memory growth", async () => {
    const { castRay, useRaycast } = rays();
    const world = await openWorld();
    const { handle, engine, physics, step } = world;
    const wall = world.box(10, 0, 1, 1, { colliderId: 7 });
    const high = world.box(0, 30, 1, 1, { colliderId: 8 });
    const at = { x: 0, y: 0 };
    const ray = engine.run(() => useRaycast({ origin: () => at, direction: RIGHT }));
    await step();
    const out = castRay(physics, { origin: ORIGIN, direction: RIGHT });
    expect(read(out)).toEqual(hitOf(wall, 7, 9, [-1, 0], [9, 0]));

    const memory = handle.bridge.getLinearMemory();
    if (memory === null) throw new Error("physics2d wasm did not export memory");
    memory.grow(1);
    castRay(physics, { origin: ORIGIN, direction: { x: 0, y: 1 } }, out);
    expect(read(out)).toEqual(hitOf(high, 8, 29, [0, -1], [0, 29]));
    at.x = 1;
    await step();
    expect(read(ray)).toEqual(hitOf(wall, 7, 8, [-1, 0], [9, 0]));
  });
});
