/**
 * A query of `useRaycast`, `useShapeCast` or `useOverlap` that is refused is a miss for its step,
 * on a real physics3d engine, dev and production. The physics goes on.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { Quat, Vec3 } from "@gwenjs/math";
import { createEntityId, GwenError, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import { useOverlap } from "../../src/composables/use-overlap";
import { useRaycast } from "../../src/composables/use-raycast";
import { useShapeCast } from "../../src/composables/use-shape-cast";
import type { Physics3DAPI } from "../../src/types/api";
import type { Physics3DColliderShape } from "../../src/types/colliders";
import type { OverlapHandle, RaycastHandle, ShapeCastHandle } from "../../src/types/joints";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
const MAX_DIST = 20;
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const ALONG_X: Vec3 = { x: 1, y: 0, z: 0 };
const DOWN: Vec3 = { x: 0, y: -1, z: 0 };
const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };
const PROBE: Physics3DColliderShape = { type: "sphere", radius: 0.25 };
const AREA: Physics3DColliderShape = { type: "sphere", radius: 0.25 };
const HALF = 0.5;
const BOX: Physics3DColliderShape = { type: "box", halfX: HALF, halfY: HALF, halfZ: HALF };
/** Ahead of the casts, then above them. */
const TARGET_AT: Vec3 = { x: 5, y: 0, z: 0 };
const OTHER_AT: Vec3 = { x: 0, y: 5, z: 0 };
const NONE = createEntityId(0, 0);

/** What the three handles read when their query has no answer. */
const MISSED = {
  ray: { hit: false, entity: NONE, distance: 0, normal: ZERO, point: ZERO },
  sweep: {
    hit: false,
    entity: NONE,
    distance: 0,
    normal: ZERO,
    point: ZERO,
    witnessA: ZERO,
    witnessB: ZERO,
  },
  overlap: { count: 0, entities: [] },
};

interface Report {
  readonly level: string;
  readonly code: string;
  readonly message: string;
  readonly source: string | undefined;
  readonly error: unknown;
}

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics3DAPI;
  /** Each error the engine reported. */
  readonly reports: Report[];
}

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  const failures: unknown[] = [];
  for (const handle of handles) {
    try {
      await handle.dispose();
    } catch (err: unknown) {
      failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
});

async function openWorld(gravity: Vec3 = ZERO): Promise<World> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
  let installed = false;
  try {
    await handle.engine.use(Physics3DPlugin({ gravity, maxEntities: 32 }));
    // The first `advance` starts the engine: do it now, so each later `advance(1)` is one step.
    await handle.advance(1, DT);
    const reports: Report[] = [];
    handle.engine.errors.on(({ level, code, message, source, error }) => {
      if (level === "error" || level === "fatal") {
        reports.push({ level, code, message, source, error });
      }
    });
    const physics = handle.engine.inject("physics3d");
    opened.push(handle);
    installed = true;
    return { handle, physics, reports };
  } finally {
    if (!installed) await handle.dispose();
  }
}

function addBox(world: World, at: Vec3): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.createBody(id, { kind: "fixed", initialPosition: at });
  world.physics.addCollider(id, { shape: BOX });
  return id;
}

/** A new engine with the two boxes, seen by the queries on return. */
async function openTargets() {
  const world = await openWorld();
  // So that no box has the zero id a miss holds.
  world.handle.engine.createEntity();
  const target = addBox(world, TARGET_AT);
  const other = addBox(world, OTHER_AT);
  await world.handle.advance(1, DT);
  return { ...world, target, other };
}

/**
 * A ray and a sweep along x from the world origin, and an overlap on the target. Each step reads
 * `from`, `at` and the three options again: a test changes them in place.
 */
function registerSlots(world: World) {
  const from = { ...ZERO };
  const at = { ...TARGET_AT };
  const rayOpts = { origin: () => from, direction: { ...ALONG_X }, maxDist: MAX_DIST };
  const sweepOpts = {
    shape: PROBE,
    origin: () => from,
    direction: { ...ALONG_X },
    maxDist: MAX_DIST,
  };
  const overlapOpts = { shape: AREA, origin: () => at, maxResults: 8 };
  const handles = world.handle.engine.run(() => ({
    ray: useRaycast(rayOpts),
    sweep: useShapeCast(sweepOpts),
    overlap: useOverlap(overlapOpts),
  }));
  /** A zero direction for the casts, a `maxResults` of -1 for the overlap. */
  const refuse = () => {
    Object.assign(rayOpts.direction, ZERO);
    Object.assign(sweepOpts.direction, ZERO);
    overlapOpts.maxResults = -1;
  };
  const accept = () => {
    Object.assign(rayOpts.direction, ALONG_X);
    Object.assign(sweepOpts.direction, ALONG_X);
    overlapOpts.maxResults = 8;
  };
  return { ...handles, from, at, refuse, accept };
}

/** A copy of all a ray handle holds. */
function heldRay({ hit, entity, distance, normal, point }: RaycastHandle) {
  return { hit, entity, distance, normal: { ...normal }, point: { ...point } };
}

/** A copy of all a shape-cast handle holds. */
function heldSweep({ hit, entity, distance, normal, point, witnessA, witnessB }: ShapeCastHandle) {
  return {
    hit,
    entity,
    distance,
    normal: { ...normal },
    point: { ...point },
    witnessA: { ...witnessA },
    witnessB: { ...witnessB },
  };
}

/** A copy of all an overlap handle holds. */
function heldOverlap({ count, entities }: OverlapHandle) {
  return { count, entities: [...entities] };
}

function held(slots: {
  readonly ray: RaycastHandle;
  readonly sweep: ShapeCastHandle;
  readonly overlap: OverlapHandle;
}) {
  return {
    ray: heldRay(slots.ray),
    sweep: heldSweep(slots.sweep),
    overlap: heldOverlap(slots.overlap),
  };
}

/** Whether each handle answers, and with which entity. */
function seen(slots: {
  readonly ray: RaycastHandle;
  readonly sweep: ShapeCastHandle;
  readonly overlap: OverlapHandle;
}) {
  const { ray, sweep, overlap } = slots;
  return [ray.hit, ray.entity, sweep.hit, sweep.entity, overlap.count, [...overlap.entities]];
}

/** The `[code, message]` of what `run` throws. */
function refusal(run: () => unknown): string[] {
  try {
    run();
  } catch (err: unknown) {
    if (err instanceof GwenError) return [err.code, err.message];
    throw err;
  }
  return ["no throw"];
}

/** The `[code, message]` of each report. */
function codes(world: World): string[][] {
  return world.reports.map(({ code, message }) => [code, message]);
}

describe("a refused 3D query slot", () => {
  it("a refused ray, sweep and overlap are a miss for that step", async () => {
    const world = await openTargets();
    const slots = registerSlots(world);
    await world.handle.advance(1, DT);
    const { target } = world;
    expect(seen(slots)).toEqual([true, target, true, target, 1, [target]]);

    slots.refuse();
    await world.handle.advance(1, DT);

    expect(held(slots)).toEqual(MISSED);
  });

  it("they answer again at the next good step", async () => {
    const world = await openTargets();
    const slots = registerSlots(world);
    await world.handle.advance(1, DT);
    expect(slots.ray.distance).toBe(4.5);
    slots.refuse();
    await world.handle.advance(1, DT);

    slots.accept();
    slots.from.x = 1;
    Object.assign(slots.at, OTHER_AT);
    await world.handle.advance(1, DT);

    const { physics, other } = world;
    expect(slots.ray.distance).toBe(3.5);
    expect(held(slots)).toEqual({
      ray: { hit: true, ...physics.castRay(slots.from, ALONG_X, MAX_DIST) },
      sweep: {
        hit: true,
        ...physics.castShape(slots.from, IDENTITY, ALONG_X, PROBE, MAX_DIST),
      },
      overlap: { count: 1, entities: [other] },
    });
  });

  it("bodies keep moving, contacts keep coming and the other queries answer in the same step", async () => {
    const world = await openWorld({ x: 0, y: -9.81, z: 0 });
    const { engine, advance } = world.handle;
    const { physics } = world;
    const floor = engine.createEntity();
    physics.createBody(floor, { kind: "fixed", initialPosition: { x: 0, y: -HALF, z: 0 } });
    physics.addCollider(floor, { shape: { type: "box", halfX: 10, halfY: HALF, halfZ: 10 } });
    const ball = engine.createEntity();
    physics.createBody(ball, { kind: "dynamic", initialPosition: { x: 0, y: 3, z: 0 } });
    physics.addCollider(ball, { shape: { type: "sphere", radius: HALF } });
    let landings = 0;
    engine.hooks.hook("physics:collision", (contacts) => {
      for (const { entityA, entityB, started } of contacts) {
        const pair = [entityA, entityB];
        if (started && pair.includes(ball) && pair.includes(floor)) landings += 1;
      }
    });

    // Good slots look down at the ball, one before and one after a refused slot of each kind.
    const froms: readonly Vec3[] = [
      { x: 0, y: 10, z: 0 },
      { x: 0.125, y: 10, z: 0 },
    ];
    const rests: readonly Vec3[] = [
      { x: 0, y: HALF, z: 0 },
      { x: 0.125, y: HALF, z: 0 },
    ];
    const ray = (from: Vec3, direction: Vec3) =>
      useRaycast({ origin: () => from, direction, maxDist: MAX_DIST });
    const sweep = (from: Vec3, direction: Vec3) =>
      useShapeCast({ shape: PROBE, origin: () => from, direction, maxDist: MAX_DIST });
    const overlap = (at: Vec3, maxResults?: number) =>
      useOverlap({
        shape: AREA,
        origin: () => at,
        ...(maxResults === undefined ? {} : { maxResults }),
      });
    const good = engine.run(() => {
      const rays = froms.map((from, index) => {
        if (index === 1) ray(ZERO, ZERO);
        return { from, ray: ray(from, DOWN) };
      });
      const sweeps = froms.map((from, index) => {
        if (index === 1) sweep(ZERO, ZERO);
        return { from, sweep: sweep(from, DOWN) };
      });
      const overlaps = rests.map((at, index) => {
        if (index === 1) overlap(ZERO, -1);
        return { at, overlap: overlap(at) };
      });
      return { rays, sweeps, overlaps };
    });
    const distances: number[] = [];
    for (let step = 0; step < 90; step += 1) {
      await advance(1, DT);
      for (const slot of good.rays) {
        expect(heldRay(slot.ray)).toEqual({
          hit: true,
          ...physics.castRay(slot.from, DOWN, MAX_DIST),
        });
      }
      for (const slot of good.sweeps) {
        expect(heldSweep(slot.sweep)).toEqual({
          hit: true,
          ...physics.castShape(slot.from, IDENTITY, DOWN, PROBE, MAX_DIST),
        });
      }
      for (const slot of good.overlaps) {
        const entities = physics.overlapShape(slot.at, IDENTITY, AREA);
        expect(heldOverlap(slot.overlap)).toEqual({ count: entities.length, entities });
      }
      distances.push(good.rays[0]?.ray.distance ?? 0);
    }

    expect(physics.getBodyState(ball)?.position.y).toBeCloseTo(HALF, 1);
    expect(landings).toBeGreaterThan(0);
    expect(distances.at(-1)).toBeGreaterThan(distances[0] ?? Number.NaN);
    expect(good.overlaps.map((slot) => [...slot.overlap.entities])).toEqual([[ball], [ball]]);
    // Three refused queries at each of the 90 steps.
    expect(world.reports).toHaveLength(270);
  });

  it("an origin or a rotation that throws is a miss too", async () => {
    const world = await openTargets();
    const throwing = new Set<string>();
    function callback<T>(name: string, value: T, error = new Error(`${name} threw`)): () => T {
      return () => {
        if (throwing.has(name)) throw error;
        return value;
      };
    }
    const typed = new GwenError("GAME:NO_PLAYER", "no player yet");
    const base = { direction: ALONG_X, maxDist: MAX_DIST };
    const slots = world.handle.engine.run(() => ({
      rays: [
        useRaycast({ ...base, origin: callback("ray origin", ZERO) }),
        useRaycast({ ...base, origin: callback("typed ray origin", ZERO, typed) }),
      ],
      sweeps: [
        useShapeCast({ ...base, shape: PROBE, origin: callback("sweep origin", ZERO) }),
        useShapeCast({ ...base, shape: PROBE, rotation: callback("sweep rotation", IDENTITY) }),
      ],
      overlaps: [
        useOverlap({ shape: AREA, origin: callback("overlap origin", TARGET_AT) }),
        useOverlap({
          shape: AREA,
          origin: () => TARGET_AT,
          rotation: callback("overlap rotation", IDENTITY),
        }),
      ],
    }));
    const all = () => ({
      rays: slots.rays.map(heldRay),
      sweeps: slots.sweeps.map(heldSweep),
      overlaps: slots.overlaps.map(heldOverlap),
    });
    await world.handle.advance(1, DT);
    expect(slots.rays.map((ray) => ray.hit)).toEqual([true, true]);
    expect(slots.sweeps.map((sweep) => sweep.hit)).toEqual([true, true]);
    expect(slots.overlaps.map((overlap) => overlap.count)).toEqual([1, 1]);

    const names = [
      "ray origin",
      "typed ray origin",
      "sweep origin",
      "sweep rotation",
      "overlap origin",
      "overlap rotation",
    ];
    for (const name of names) throwing.add(name);
    await world.handle.advance(1, DT);

    expect(all()).toEqual({
      rays: [MISSED.ray, MISSED.ray],
      sweeps: [MISSED.sweep, MISSED.sweep],
      overlaps: [MISSED.overlap, MISSED.overlap],
    });
    expect(codes(world)).toEqual(
      names.map((name) =>
        name === "typed ray origin"
          ? [typed.code, typed.message]
          : ["CORE:PLUGIN_RUNTIME_ERROR", `${name} threw`],
      ),
    );
  });

  it("the error is reported with its code and source", async () => {
    const world = await openTargets();
    const good = registerSlots(world);
    const bad = registerSlots(world);
    await world.handle.advance(3, DT);
    expect(world.reports).toEqual([]);

    bad.refuse();
    await world.handle.advance(3, DT);

    const { physics } = world;
    const [rayCode, rayMessage] = refusal(() => physics.castRay(ZERO, ZERO, MAX_DIST));
    const [sweepCode, sweepMessage] = refusal(() =>
      physics.castShape(ZERO, IDENTITY, ZERO, PROBE, MAX_DIST),
    );
    expect([rayCode, sweepCode]).toEqual(["PHYSICS3D:INVALID_QUERY", "PHYSICS3D:INVALID_QUERY"]);
    const report = (code: string | undefined, message: unknown) => ({
      level: "error",
      code,
      message,
      source: "@gwenjs/physics3d",
      error: expect.objectContaining({ code, message }),
    });
    const step = [
      report(rayCode, rayMessage),
      report(sweepCode, sweepMessage),
      // The message holds an address of the heap: the one of its own error.
      report("CORE:INVALID_SHARED_BUFFER", expect.stringContaining("invalid shared buffer")),
    ];
    expect(world.reports).toEqual([...step, ...step, ...step]);
    for (const { message, error } of world.reports) {
      expect(error).toBeInstanceOf(GwenError);
      expect(error).toHaveProperty("message", message);
    }

    bad.accept();
    await world.handle.advance(1, DT);
    expect(world.reports).toHaveLength(9);
    expect(seen(good)).toEqual(seen(bad));
  });

  it("physics.step() keeps the same rule", async () => {
    const world = await openTargets();
    const slots = registerSlots(world);
    await world.handle.advance(1, DT);
    const { physics, target } = world;
    expect(seen(slots)).toEqual([true, target, true, target, 1, [target]]);

    slots.refuse();
    expect(() => physics.step(DT)).not.toThrow();

    expect(held(slots)).toEqual(MISSED);
    expect(world.reports.map(({ code }) => code)).toEqual([
      "PHYSICS3D:INVALID_QUERY",
      "PHYSICS3D:INVALID_QUERY",
      "CORE:INVALID_SHARED_BUFFER",
    ]);
    expect(refusal(() => physics.castRay(ZERO, ZERO, MAX_DIST))[0]).toBe("PHYSICS3D:INVALID_QUERY");
    expect(refusal(() => physics.castShape(ZERO, IDENTITY, ZERO, PROBE, MAX_DIST))[0]).toBe(
      "PHYSICS3D:INVALID_QUERY",
    );
    expect(
      refusal(() => physics.overlapShape(TARGET_AT, IDENTITY, AREA, { maxResults: -1 }))[0],
    ).toBe("CORE:INVALID_SHARED_BUFFER");
    expect(refusal(() => physics.step(Number.NaN))[0]).toBe("PHYSICS3D:INVALID_STEP_DELTA");

    slots.accept();
    physics.step(DT);
    expect(seen(slots)).toEqual([true, target, true, target, 1, [target]]);
  });

  it("a turret at the place of its target", async () => {
    const world = await openTargets();
    const me = { ...ZERO };
    const aim = { ...ZERO };
    const ray = world.handle.engine.run(() =>
      useRaycast({
        origin: () => {
          aim.x = TARGET_AT.x - me.x;
          aim.y = TARGET_AT.y - me.y;
          aim.z = TARGET_AT.z - me.z;
          return me;
        },
        direction: aim,
        maxDist: MAX_DIST,
      }),
    );
    await world.handle.advance(1, DT);
    expect([ray.hit, ray.entity, ray.distance]).toEqual([true, world.target, 4.5]);

    Object.assign(me, TARGET_AT);
    await world.handle.advance(1, DT);
    expect(heldRay(ray)).toEqual(MISSED.ray);

    Object.assign(me, { x: 1, y: 0, z: 0 });
    await world.handle.advance(1, DT);
    expect([ray.hit, ray.entity, ray.distance]).toEqual([true, world.target, 3.5]);
  });

  it("two engines: a refused query in one reports nothing in the other", async () => {
    const one = await openTargets();
    const two = await openTargets();
    const bad = registerSlots(one);
    const good = registerSlots(two);
    bad.refuse();

    await one.handle.advance(1, DT);
    await two.handle.advance(1, DT);

    expect(one.reports.map(({ code, source }) => [code, source])).toEqual([
      ["PHYSICS3D:INVALID_QUERY", "@gwenjs/physics3d"],
      ["PHYSICS3D:INVALID_QUERY", "@gwenjs/physics3d"],
      ["CORE:INVALID_SHARED_BUFFER", "@gwenjs/physics3d"],
    ]);
    expect(two.reports).toEqual([]);
    expect(seen(good)).toEqual([true, two.target, true, two.target, 1, [two.target]]);
  });
});
