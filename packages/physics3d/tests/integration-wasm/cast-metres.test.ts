/**
 * A 3D cast answers in metres for any length of direction, on a real physics3d engine, dev and
 * production. "The four calls" are `castRay`, `castShape`, `useRaycast` and `useShapeCast`.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import { useRaycast } from "../../src/composables/use-raycast";
import { useShapeCast } from "../../src/composables/use-shape-cast";
import type { Physics3DAPI } from "../../src/types/api";
import type { Physics3DColliderShape } from "../../src/types/colliders";
import type { RayHit, ShapeHit } from "../../src/types/joints";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
const ZERO = { x: 0, y: 0, z: 0 };
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const RADIUS = 0.25;
const PROBE: Physics3DColliderShape = { type: "sphere", radius: RADIUS };
/** How far two answers off axis may be from each other. */
const TOLERANCE = 1e-4;
const LENGTHS = [1, 2, 0.5];
const ALONG_X = { x: 1, y: 0, z: 0 };
const AGAINST_X = { x: -1, y: 0, z: 0 };
const OFF_AXIS = { x: 2 / Math.sqrt(6), y: 1 / Math.sqrt(6), z: -1 / Math.sqrt(6) };

type Hit = RayHit & Partial<Pick<ShapeHit, "witnessA" | "witnessB">>;

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics3DAPI;
}

interface Call {
  readonly name: string;
  /** How far ahead of `origin` the call already reaches: the radius of the swept shape. */
  readonly reach: number;
  readonly cast: (
    world: World,
    origin: Vec3,
    direction: Vec3,
    maxDist: number,
  ) => Promise<Hit | null>;
}

const CALLS: readonly Call[] = [
  {
    name: "castRay",
    reach: 0,
    cast: async ({ physics }, origin, direction, maxDist) =>
      physics.castRay(origin, direction, maxDist),
  },
  {
    name: "castShape",
    reach: RADIUS,
    cast: async ({ physics }, origin, direction, maxDist) =>
      physics.castShape(origin, IDENTITY, direction, PROBE, maxDist),
  },
  {
    name: "useRaycast",
    reach: 0,
    cast: async ({ handle }, origin, direction, maxDist) => {
      const slot = handle.engine.run(() =>
        useRaycast({ origin: () => origin, direction, maxDist }),
      );
      await handle.advance(1, DT);
      const { hit, entity, distance, normal, point } = slot;
      const seen = hit ? { entity, distance, normal: { ...normal }, point: { ...point } } : null;
      slot.dispose();
      return seen;
    },
  },
  {
    name: "useShapeCast",
    reach: RADIUS,
    cast: async ({ handle }, origin, direction, maxDist) => {
      const slot = handle.engine.run(() =>
        useShapeCast({ shape: PROBE, origin: () => origin, direction, maxDist }),
      );
      await handle.advance(1, DT);
      const { hit, entity, distance, normal, point, witnessA, witnessB } = slot;
      const seen = hit
        ? {
            entity,
            distance,
            normal: { ...normal },
            point: { ...point },
            witnessA: { ...witnessA },
            witnessB: { ...witnessB },
          }
        : null;
      slot.dispose();
      return seen;
    },
  },
];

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

/** A new engine that the `afterEach` disposes. */
async function openWorld(): Promise<World> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
  let installed = false;
  try {
    await handle.engine.use(Physics3DPlugin({ gravity: ZERO, maxEntities: 32 }));
    // The first `advance` starts the engine: do it now, so each later `advance(1)` is one step.
    await handle.advance(1, DT);
    const physics = handle.engine.inject("physics3d");
    opened.push(handle);
    installed = true;
    return { handle, physics };
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** A static wall, 1 m thick and 8 m wide, centred at `x`. Seen by the queries after a step. */
function addWall({ handle, physics }: World, x: number): EntityId {
  const id = handle.engine.createEntity();
  physics.createBody(id, { kind: "fixed", initialPosition: { x, y: 0, z: 0 } });
  physics.addCollider(id, { shape: { type: "box", halfX: 0.5, halfY: 4, halfZ: 4 } });
  return id;
}

function scaled({ x, y, z }: Vec3, length: number): Vec3 {
  return { x: x * length, y: y * length, z: z * length };
}

/** All the numbers of a hit, in one list. */
function numbers({ distance, normal, point, witnessA, witnessB }: Hit): number[] {
  const vectors = [normal, point, witnessA, witnessB];
  return [distance, ...vectors.flatMap((v) => (v ? [v.x, v.y, v.z] : []))];
}

describe("physics3d cast distances on the real engine", () => {
  it("a ray along a direction of length 2 answers 3.5 metres to a wall at 3.5 m", async () => {
    const world = await openWorld();
    addWall(world, 4);
    await world.handle.advance(1, DT);

    expect(world.physics.castRay(ZERO, { x: 2, y: 0, z: 0 }, 20)?.distance).toBe(3.5);
  });

  it("the four calls answer the same hit for directions of length 1, 2 and 0.5", async () => {
    const world = await openWorld();
    const wall = addWall(world, 4);
    await world.handle.advance(1, DT);

    for (const { name, reach, cast } of CALLS) {
      for (const direction of [ALONG_X, OFF_AXIS]) {
        const answers: (Hit | null)[] = [];
        for (const length of LENGTHS) {
          answers.push(await cast(world, ZERO, scaled(direction, length), 20));
        }
        const [first, ...others] = answers;
        if (!first) throw new Error(`${name} missed the wall with a direction of length 1`);
        expect(first.entity, name).toBe(wall);
        // The face at 3.5 m, less what the shape already reaches, along the slope of the cast.
        expect(first.distance, name).toBeCloseTo((3.5 - reach) / direction.x, 4);
        expect(first.normal.x, name).toBeCloseTo(-1, 4);
        expect(first.point.x, name).toBeCloseTo(3.5, 4);

        if (direction === ALONG_X) {
          expect(others, name).toEqual([first, first]);
          continue;
        }
        const expected = numbers(first);
        for (const other of others) {
          if (!other) throw new Error(`${name} missed the wall off axis`);
          expect(other.entity, name).toBe(wall);
          const gaps = numbers(other).map((n, i) => Math.abs(n - (expected[i] ?? Number.NaN)));
          expect(Math.max(...gaps), name).toBeLessThanOrEqual(TOLERANCE);
        }
      }
    }
  });

  it("maxDist is in metres for the four calls at the three lengths", async () => {
    const world = await openWorld();
    // Faces at x = 4 and x = -6.
    const near = addWall(world, 4.5);
    const far = addWall(world, -6.5);
    await world.handle.advance(1, DT);

    for (const { name, reach, cast } of CALLS) {
      // Start behind by what the shape reaches: it then travels 4 m or 6 m before it touches.
      const toNear = scaled(ALONG_X, -reach);
      const toFar = scaled(AGAINST_X, -reach);
      for (const length of LENGTHS) {
        const label = `${name}, length ${length}`;
        const hit = await cast(world, toNear, scaled(ALONG_X, length), 5);
        expect(hit?.entity, label).toBe(near);
        expect(hit?.distance, label).toBeCloseTo(4, 4);
        expect(await cast(world, toFar, scaled(AGAINST_X, length), 5), label).toBeNull();
        // The wall is there: only `maxDist` hides it.
        const beyond = await cast(world, toFar, scaled(AGAINST_X, length), 7);
        expect(beyond?.entity, label).toBe(far);
        expect(beyond?.distance, label).toBeCloseTo(6, 4);
      }
    }
  });
});
