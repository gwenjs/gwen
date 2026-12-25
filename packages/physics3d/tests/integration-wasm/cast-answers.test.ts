/**
 * What a 3D cast answers today, on a real physics3d engine, dev and production.
 * "The four calls" are `castRay`, `castShape`, `useRaycast` and `useShapeCast`.
 *
 * The literals are the f32 values the WASM gives back, compared bit for bit: a change of one of
 * them is a change of behaviour. `witnessA` is in world space, `witnessB` in the local space of the
 * moving shape.
 */
import { afterEach, describe, expect, it } from "vitest";
import { quatFromAxisAngle, quatInverse, quatRotateVec3, type Quat, type Vec3 } from "@gwenjs/math";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import { useRaycast } from "../../src/composables/use-raycast";
import { useShapeCast } from "../../src/composables/use-shape-cast";
import type { Physics3DAPI } from "../../src/types/api";
import type { Physics3DColliderShape } from "../../src/types/colliders";
import type { RaycastHandle, ShapeCastHandle, ShapeHit } from "../../src/types/joints";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
const MAX_DIST = 20;
const ZERO = { x: 0, y: 0, z: 0 };
const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };
const PROBE: Physics3DColliderShape = { type: "sphere", radius: 0.25 };
/** How far a witness point may be from where the other one puts it. */
const TOLERANCE = 1e-4;

/** A static box. */
interface Target {
  readonly center: Vec3;
  readonly half: Vec3;
  readonly rotation: Quat;
}

const TARGET: Target = {
  center: { x: 0.25, y: -0.5, z: 0.125 },
  half: { x: 1, y: 0.75, z: 0.5 },
  rotation: IDENTITY,
};

function unit(x: number, y: number, z: number): Vec3 {
  const length = Math.hypot(x, y, z);
  return { x: x / length, y: y / length, z: z / length };
}

/** Five metres before the centre of `TARGET`, a little off it so the answers are not round. */
function originOf(direction: Vec3): Vec3 {
  return {
    x: TARGET.center.x + 0.125 - 5 * direction.x,
    y: TARGET.center.y + 0.0625 - 5 * direction.y,
    z: TARGET.center.z - 0.03125 - 5 * direction.z,
  };
}

interface Ray {
  readonly distance: number;
  readonly normal: Vec3;
  readonly point: Vec3;
}

interface Sweep extends Ray {
  readonly witnessA: Vec3;
  readonly witnessB: Vec3;
}

interface Answer {
  readonly direction: Vec3;
  readonly ray: Ray;
  readonly sweep: Sweep;
}

/** One axis: the direction of the case the refusals start from. */
const ALONG_X: Answer = {
  direction: unit(1, 0, 0),
  ray: {
    distance: 3.875,
    normal: { x: -1, y: 0, z: 0 },
    point: { x: -0.75, y: -0.4375, z: 0.09375 },
  },
  sweep: {
    distance: 3.625001907348633,
    normal: { x: -1, y: -0.000012553485248645302, z: -0.000013599608791992068 },
    point: { x: -0.75, y: -0.43815308809280396, z: 0.09382826834917068 },
    witnessA: { x: -0.75, y: -0.43815308809280396, z: 0.09382826834917068 },
    witnessB: { x: 0.2499980926513672, y: -0.0006531327962875366, z: 0.00007823482155799866 },
  },
};

/** `ALONG_X`, then four directions off every axis. */
const ANSWERS: readonly Answer[] = [
  ALONG_X,
  {
    direction: unit(1, 1, 0),
    ray: {
      distance: 3.8509514331817627,
      normal: { x: 0, y: -1, z: 0 },
      point: { x: -0.4375, y: -1.25, z: 0.09375 },
    },
    sweep: {
      distance: 3.4973745346069336,
      normal: { x: 0.0000064562950683466624, y: -1, z: -0.0001033007210935466 },
      point: { x: -0.6851975321769714, y: -1.25, z: 0.09478749334812164 },
      witnessA: { x: -0.6851975321769714, y: -1.25, z: 0.09478749334812164 },
      witnessB: { x: 0.002363443374633789, y: 0.24997305870056152, z: 0.0010374803096055984 },
    },
  },
  {
    direction: unit(2, -1, 3),
    ray: {
      distance: 4.415366172790527,
      normal: { x: 0, y: 0, z: -1 },
      point: { x: 0.0625, y: -0.28125, z: -0.3749997615814209 },
    },
    sweep: {
      distance: 4.103521347045898,
      normal: { x: -0.00013736025721300393, y: 0, z: -1 },
      point: { x: -0.10421746969223022, y: -0.19793784618377686, z: -0.3749999701976776 },
      witnessA: { x: -0.10421746969223022, y: -0.19793784618377686, z: -0.3749999701976776 },
      witnessB: { x: 0.000008344650268554688, y: -0.00005054473876953125, z: 0.2500004768371582 },
    },
  },
  {
    direction: unit(-1, 2, 2),
    ray: {
      distance: 4.296875,
      normal: { x: 0, y: 0, z: -1 },
      point: { x: 0.609375, y: -0.9062497615814209, z: -0.3749997615814209 },
    },
    sweep: {
      distance: 3.9218339920043945,
      normal: { x: 0.000042157793359365314, y: 0.000019573260942706838, z: -1 },
      point: { x: 0.7343822717666626, y: -1.1562594175338745, z: -0.375 },
      witnessA: { x: 0.7343822717666626, y: -1.1562594175338745, z: -0.375 },
      witnessB: { x: -0.000017523765563964844, y: 0.00003981590270996094, z: 0.25 },
    },
  },
  {
    direction: unit(3, 1, -2),
    ray: {
      distance: 4.006122589111328,
      normal: { x: 0, y: 0, z: 1 },
      point: { x: -0.4218745231628418, y: -0.7031248807907104, z: 0.6249997615814209 },
    },
    sweep: {
      distance: 3.5449464321136475,
      normal: { x: -0.16452659666538239, y: 0, z: 0.986372709274292 },
      point: { x: -0.7499999403953552, y: -0.8264117240905762, z: 0.625 },
      witnessA: { x: -0.7499999403953552, y: -0.8264117240905762, z: 0.625 },
      witnessB: { x: 0.04163813591003418, y: -0.00003230571746826172, z: -0.24650788307189941 },
    },
  },
];

const CODE = "PHYSICS3D:INVALID_QUERY";

/** A direction each cast refuses, and the whole message of the refusal. */
const REFUSED: readonly (readonly [Vec3, string])[] = [
  [
    ZERO,
    "[GWEN] physics3d query field direction is 0; it must be finite and within ±MAX_WORLD_EXTENT.\nSee https://gwenjs.github.io/gwen/api/errors#physics3d-invalid-query (PHYSICS3D:INVALID_QUERY)",
  ],
  [
    { x: Number.NaN, y: 0, z: 0 },
    "[GWEN] physics3d query field dx is NaN; it must be finite and within ±MAX_WORLD_EXTENT.\nSee https://gwenjs.github.io/gwen/api/errors#physics3d-invalid-query (PHYSICS3D:INVALID_QUERY)",
  ],
  [
    { x: 0, y: Number.POSITIVE_INFINITY, z: 0 },
    "[GWEN] physics3d query field dy is inf; it must be finite and within ±MAX_WORLD_EXTENT.\nSee https://gwenjs.github.io/gwen/api/errors#physics3d-invalid-query (PHYSICS3D:INVALID_QUERY)",
  ],
  [
    { x: 0, y: 0, z: Number.NEGATIVE_INFINITY },
    "[GWEN] physics3d query field dz is -inf; it must be finite and within ±MAX_WORLD_EXTENT.\nSee https://gwenjs.github.io/gwen/api/errors#physics3d-invalid-query (PHYSICS3D:INVALID_QUERY)",
  ],
];

/** The moving box of the witness points: turned, and away from the origin. */
const MOVING_HALF = { x: 0.5, y: 0.25, z: 0.375 };
const MOVING: Physics3DColliderShape = {
  type: "box",
  halfX: MOVING_HALF.x,
  halfY: MOVING_HALF.y,
  halfZ: MOVING_HALF.z,
};
const MOVING_ROTATION = quatFromAxisAngle(unit(1, 2, 3), 0.65);
const FROM = { x: -4, y: 1.5, z: 2 };
const STRUCK_CENTER = { x: 2, y: 0.5, z: -1 };
const TOWARDS_STRUCK = unit(
  STRUCK_CENTER.x - FROM.x,
  STRUCK_CENTER.y - FROM.y + 0.2,
  STRUCK_CENTER.z - FROM.z - 0.1,
);
/** The box that is hit: square to the world, then turned too. */
const STRUCK: readonly Target[] = [
  { center: STRUCK_CENTER, half: TARGET.half, rotation: IDENTITY },
  { center: STRUCK_CENTER, half: TARGET.half, rotation: quatFromAxisAngle(unit(2, -1, 1), 0.45) },
];

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics3DAPI;
  /** `[code, message]` of each error the engine reported. */
  readonly errors: string[][];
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

/** A new engine that holds `target`, seen by the queries on return. */
async function openWorld(target: Target): Promise<World & { readonly id: EntityId }> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
  let installed = false;
  try {
    await handle.engine.use(Physics3DPlugin({ gravity: ZERO, maxEntities: 32 }));
    // The first `advance` starts the engine: do it now, so each later `advance(1)` is one step.
    await handle.advance(1, DT);
    const errors: string[][] = [];
    handle.engine.errors.on((event) => {
      if (event.level === "error" || event.level === "fatal") {
        errors.push([event.code, event.message]);
      }
    });
    const physics = handle.engine.inject("physics3d");
    const id = handle.engine.createEntity();
    physics.createBody(id, {
      kind: "fixed",
      initialPosition: target.center,
      initialRotation: target.rotation,
    });
    const { x, y, z } = target.half;
    physics.addCollider(id, { shape: { type: "box", halfX: x, halfY: y, halfZ: z } });
    await handle.advance(1, DT);
    opened.push(handle);
    installed = true;
    return { handle, physics, errors, id };
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** `[castRay, castShape]` of the case `direction`. */
function direct(physics: Physics3DAPI, direction: Vec3) {
  const origin = originOf(direction);
  return [
    physics.castRay(origin, direction, MAX_DIST),
    physics.castShape(origin, IDENTITY, direction, PROBE, MAX_DIST),
  ];
}

/** `useRaycast` from the origin of `direction`. Each step reads `direction` again. */
function registerRay(world: World, direction: Vec3) {
  const from = originOf(direction);
  return world.handle.engine.run(() =>
    useRaycast({ origin: () => from, direction, maxDist: MAX_DIST }),
  );
}

/** Same for `useShapeCast`. */
function registerSweep(world: World, direction: Vec3) {
  const from = originOf(direction);
  return world.handle.engine.run(() =>
    useShapeCast({ shape: PROBE, origin: () => from, direction, maxDist: MAX_DIST }),
  );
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

/** Where `local`, a point of the moving box, is in the world at the place of the impact. */
function atImpact(local: Vec3, distance: number): Vec3 {
  return {
    x: FROM.x + local.x + TOWARDS_STRUCK.x * distance,
    y: FROM.y + local.y + TOWARDS_STRUCK.y * distance,
    z: FROM.z + local.z + TOWARDS_STRUCK.z * distance,
  };
}

function apart(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** How far `point` is outside the face of `target` it is closest to: 0 on the surface. */
function offSurface(point: Vec3, target: Target): number {
  const { center, half, rotation } = target;
  const local = quatRotateVec3(quatInverse(rotation), {
    x: point.x - center.x,
    y: point.y - center.y,
    z: point.z - center.z,
  });
  return Math.max(
    Math.abs(local.x) - half.x,
    Math.abs(local.y) - half.y,
    Math.abs(local.z) - half.z,
  );
}

function expectWitnesses(hit: Omit<ShapeHit, "entity" | "normal">, target: Target): void {
  const { witnessA, witnessB, point, distance } = hit;
  expect(witnessA).toEqual(point);
  expect(Math.abs(offSurface(witnessA, target))).toBeLessThanOrEqual(TOLERANCE);
  const turned = atImpact(quatRotateVec3(MOVING_ROTATION, witnessB), distance);
  expect(apart(turned, witnessA)).toBeLessThanOrEqual(TOLERANCE);
  // Read as a world point it is nowhere near, and moved without the turn it misses.
  expect(apart(witnessB, witnessA)).toBeGreaterThan(0.5);
  expect(apart(atImpact(witnessB, distance), witnessA)).toBeGreaterThan(0.1);
}

describe("physics3d cast answers on the real engine", () => {
  it("unit directions answer these values bit for bit", async () => {
    const { physics, id: entity } = await openWorld(TARGET);
    const seen = ANSWERS.map(({ direction }) => direct(physics, direction));
    expect(seen).toEqual(
      ANSWERS.map(({ ray, sweep }) => [
        { entity, ...ray },
        { entity, ...sweep },
      ]),
    );
  });

  it("the composables hold what the direct calls answer", async () => {
    const world = await openWorld(TARGET);
    const entity = world.id;
    const slots = ANSWERS.map(({ direction }) => ({
      ray: registerRay(world, direction),
      sweep: registerSweep(world, direction),
    }));
    await world.handle.advance(1, DT);
    const held = slots.map(({ ray, sweep }) => [heldRay(ray), heldSweep(sweep)]);
    expect(held).toEqual(
      ANSWERS.map(({ ray, sweep }) => [
        { hit: true, entity, ...ray },
        { hit: true, entity, ...sweep },
      ]),
    );
    expect(held).toEqual(
      ANSWERS.map(({ direction }) =>
        direct(world.physics, direction).map((answer) => ({ hit: true, ...answer })),
      ),
    );
  });

  it("witnessA is on the hit box and witnessB is local to the moving box", async () => {
    for (const target of STRUCK) {
      const world = await openWorld(target);
      const hit = world.physics.castShape(FROM, MOVING_ROTATION, TOWARDS_STRUCK, MOVING, MAX_DIST);
      if (hit === null) throw new Error("expected a hit");
      expect(hit.entity).toBe(world.id);
      expectWitnesses(hit, target);
    }
  });

  it("useShapeCast holds the same witness points", async () => {
    for (const target of STRUCK) {
      const world = await openWorld(target);
      const sweep = world.handle.engine.run(() =>
        useShapeCast({
          shape: MOVING,
          origin: () => FROM,
          rotation: () => MOVING_ROTATION,
          direction: TOWARDS_STRUCK,
          maxDist: MAX_DIST,
        }),
      );
      await world.handle.advance(1, DT);
      expect([sweep.hit, sweep.entity]).toEqual([true, world.id]);
      expectWitnesses(sweep, target);
    }
  });

  it("a refused direction throws this code and message", async () => {
    const { physics } = await openWorld(TARGET);
    const from = originOf(ALONG_X.direction);
    const seen = REFUSED.map(([direction]) => [
      refusal(() => physics.castRay(from, direction, MAX_DIST)),
      refusal(() => physics.castShape(from, IDENTITY, direction, PROBE, MAX_DIST)),
    ]);
    expect(seen).toEqual(
      REFUSED.map(([, message]) => [
        [CODE, message],
        [CODE, message],
      ]),
    );
  });

  it("a refused direction of a composable at the step", async () => {
    // A refused step stops the plugin: each direction and each composable has its own engine.
    for (const [refused, message] of REFUSED) {
      const event = [
        "CORE:PLUGIN_RUNTIME_ERROR",
        `[@gwenjs/physics3d] onBeforeUpdate threw: ${message}`,
      ];

      const rays = await openWorld(TARGET);
      const rayDirection = { ...ALONG_X.direction };
      const ray = registerRay(rays, rayDirection);
      await rays.handle.advance(1, DT);
      const rayHit = { hit: true, entity: rays.id, ...ALONG_X.ray };
      expect(heldRay(ray)).toEqual(rayHit);
      Object.assign(rayDirection, refused);
      await rays.handle.advance(3, DT);
      expect(rays.errors).toEqual([event]);
      expect(heldRay(ray)).toEqual(rayHit);

      const sweeps = await openWorld(TARGET);
      const sweepDirection = { ...ALONG_X.direction };
      const sweep = registerSweep(sweeps, sweepDirection);
      await sweeps.handle.advance(1, DT);
      const sweepHit = { hit: true, entity: sweeps.id, ...ALONG_X.sweep };
      expect(heldSweep(sweep)).toEqual(sweepHit);
      Object.assign(sweepDirection, refused);
      await sweeps.handle.advance(3, DT);
      expect(sweeps.errors).toEqual([event]);
      expect(heldSweep(sweep)).toEqual(sweepHit);
    }
  });
});
