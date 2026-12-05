/**
 * Real physics2d WASM. `queryRadius` and `queryRect` return the entities whose
 * colliders touch the shape, honour `layer` and `mask`, reject an extent past
 * the world limit, and never leak a body between two engines.
 */
import { describe, expect, it } from "vitest";

import { GwenWasmError, type EntityId } from "../../src/index.js";
import "../../../physics2d/src/augment";
import { Physics2DErrorCodes } from "../../../physics2d/src/errors";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI } from "../../../physics2d/src/types";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const DT = 1 / 60;
/** `MAX_WORLD_EXTENT` of the Rust query guard. */
const MAX_EXTENT = 1e7;
/** Next f32 above 1e7. Integers below 2^24 are exact, so this is `next_up`. */
const PAST_EXTENT = 1e7 + 1;

type Scene = Record<"near" | "diag" | "up" | "side" | "far", EntityId>;

function sorted(ids: readonly EntityId[]): EntityId[] {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** A fixed body with one ball collider. It never moves. */
function ball(
  handle: RealEngineHandle,
  physics: Physics2DAPI,
  x: number,
  y: number,
  radius: number,
  opts?: { layer?: string; mask?: string[] },
): EntityId {
  const id = handle.engine.createEntity();
  physics.addRigidBody(id, "fixed", x, y);
  physics.addBallCollider(id, radius, opts);
  return id;
}

async function openPhysics(
  handle: RealEngineHandle,
  layers?: Record<string, number>,
): Promise<Physics2DAPI> {
  await handle.engine.use(
    Physics2DPlugin({
      pixelsPerMeter: 1,
      gravity: { x: 0, y: 0 },
      maxEntities: 32,
      ...(layers === undefined ? {} : { layers }),
    }),
  );
  return handle.engine.inject("physics2d");
}

/** Build a scene, step once so the broad phase holds it, then run the queries. */
async function withScene<Ids, Result>(
  build: (handle: RealEngineHandle, physics: Physics2DAPI) => Ids,
  run: (physics: Physics2DAPI, ids: Ids) => Result,
  layers?: Record<string, number>,
): Promise<Result> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
  try {
    const physics = await openPhysics(handle, layers);
    const ids = build(handle, physics);
    await handle.advance(1, DT);
    return run(physics, ids);
  } finally {
    await handle.dispose();
  }
}

function buildScene(handle: RealEngineHandle, physics: Physics2DAPI): Scene {
  return {
    near: ball(handle, physics, 0, 0, 0.25),
    diag: ball(handle, physics, 0.9, 0.9, 0.1),
    up: ball(handle, physics, 0, 1.5, 0.25),
    side: ball(handle, physics, 1.5, 0, 0.25),
    far: ball(handle, physics, 5, 5, 0.5),
  };
}

const layers = { solid: 0, ghost: 1 };

/** Two overlapping balls: `solid` takes the default mask, `ghost` accepts only `solid`. */
function buildLayers(
  handle: RealEngineHandle,
  physics: Physics2DAPI,
): Record<"solidBody" | "ghostBody", EntityId> {
  return {
    solidBody: ball(handle, physics, 0, 0, 0.5, { layer: "solid" }),
    ghostBody: ball(handle, physics, 1, 0, 0.5, { layer: "ghost", mask: ["solid"] }),
  };
}

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

describe("physics2d scene queries on the real wasm", () => {
  it("queryRadius(0, 0, 1) finds the centre body and not the diagonal body the circle does not reach", async () => {
    const result = await withScene(buildScene, (physics, s) => ({
      found: physics.queryRadius(0, 0, 1),
      expected: [s.near],
    }));
    expect(sorted(result.found)).toEqual(sorted(result.expected));
  });

  it("queryRadius(0, 0, 2) finds the four bodies within 2 and not the far one", async () => {
    const result = await withScene(buildScene, (physics, s) => ({
      found: physics.queryRadius(0, 0, 2),
      expected: [s.near, s.diag, s.up, s.side],
    }));
    expect(sorted(result.found)).toEqual(sorted(result.expected));
  });

  it("queryRect(0, 0, 1, 1) finds the diagonal body the circle missed", async () => {
    const result = await withScene(buildScene, (physics, s) => ({
      found: physics.queryRect(0, 0, 1, 1),
      expected: [s.near, s.diag],
    }));
    expect(sorted(result.found)).toEqual(sorted(result.expected));
  });

  it("queryRect(0, 0, 0.2, 2) reads the half-width first: it finds the tall neighbour and not the side one", async () => {
    const result = await withScene(buildScene, (physics, s) => ({
      found: physics.queryRect(0, 0, 0.2, 2),
      expected: [s.near, s.up],
    }));
    expect(sorted(result.found)).toEqual(sorted(result.expected));
  });

  it("queryRect(0, 0, 2, 0.2) finds the side neighbour and not the tall one", async () => {
    const result = await withScene(buildScene, (physics, s) => ({
      found: physics.queryRect(0, 0, 2, 0.2),
      expected: [s.near, s.side],
    }));
    expect(sorted(result.found)).toEqual(sorted(result.expected));
  });

  it("a query far from every body answers an empty list, for a circle and for a rectangle", async () => {
    const result = await withScene(buildScene, (physics) => ({
      circle: physics.queryRadius(20, 20, 1),
      rect: physics.queryRect(20, 20, 1, 1),
    }));
    expect(result.circle).toEqual([]);
    expect(result.rect).toEqual([]);
  });

  it("the largest accepted radius and half-extents find every body", async () => {
    const result = await withScene(buildScene, (physics, s) => ({
      circle: physics.queryRadius(0, 0, MAX_EXTENT),
      rect: physics.queryRect(0, 0, MAX_EXTENT, MAX_EXTENT),
      expected: [s.near, s.diag, s.up, s.side, s.far],
    }));
    expect(sorted(result.circle)).toEqual(sorted(result.expected));
    expect(sorted(result.rect)).toEqual(sorted(result.expected));
  });

  it("a radius past 1e7 throws PHYSICS2D:INVALID_QUERY naming the radius", async () => {
    const caught = await withScene(buildScene, (physics) =>
      thrown(() => physics.queryRadius(0, 0, PAST_EXTENT)),
    );
    expect(caught).toBeInstanceOf(GwenWasmError);
    if (!(caught instanceof GwenWasmError)) return;
    expect(caught.code).toBe(Physics2DErrorCodes.INVALID_QUERY);
    expect(caught.message).toContain("radius");
    expect(caught.message).toContain(String(PAST_EXTENT));
  });

  it("a half-height past 1e7 throws PHYSICS2D:INVALID_QUERY naming hh", async () => {
    const caught = await withScene(buildScene, (physics) =>
      thrown(() => physics.queryRect(0, 0, 1, PAST_EXTENT)),
    );
    expect(caught).toBeInstanceOf(GwenWasmError);
    if (!(caught instanceof GwenWasmError)) return;
    expect(caught.code).toBe(Physics2DErrorCodes.INVALID_QUERY);
    expect(caught.message).toContain("hh");
    expect(caught.message).toContain(String(PAST_EXTENT));
  });

  it("queryRadius(0, 0, 0) and queryRect(0, 0, 0, 0) answer the body under the point, and a negative radius throws PHYSICS2D:INVALID_QUERY naming radius", async () => {
    const result = await withScene(buildScene, (physics, s) => ({
      circle: physics.queryRadius(0, 0, 0),
      rect: physics.queryRect(0, 0, 0, 0),
      caught: thrown(() => physics.queryRadius(0, 0, -1)),
      expected: [s.near],
    }));
    expect(sorted(result.circle)).toEqual(sorted(result.expected));
    expect(sorted(result.rect)).toEqual(sorted(result.expected));
    expect(result.caught).toBeInstanceOf(GwenWasmError);
    if (!(result.caught instanceof GwenWasmError)) return;
    expect(result.caught.code).toBe(Physics2DErrorCodes.INVALID_QUERY);
    expect(result.caught.message).toContain("radius");
    expect(result.caught.message).toContain("-1");
  });

  it("a mask selects colliders by their layer: mask solid finds only the solid body", async () => {
    const result = await withScene(
      buildLayers,
      (physics, s) => ({
        circle: physics.queryRadius(0, 0, 3, { mask: "solid" }),
        rect: physics.queryRect(0, 0, 3, 3, { mask: "solid" }),
        expected: [s.solidBody],
      }),
      layers,
    );
    expect(sorted(result.circle)).toEqual(sorted(result.expected));
    expect(sorted(result.rect)).toEqual(sorted(result.expected));
  });

  it("a layer selects colliders by their mask: layer ghost finds the body that accepts ghost", async () => {
    const result = await withScene(
      buildLayers,
      (physics, s) => ({
        circle: physics.queryRadius(0, 0, 3, { layer: "ghost" }),
        rect: physics.queryRect(0, 0, 3, 3, { layer: "ghost" }),
        expected: [s.solidBody],
      }),
      layers,
    );
    expect(sorted(result.circle)).toEqual(sorted(result.expected));
    expect(sorted(result.rect)).toEqual(sorted(result.expected));
  });

  it("two engines keep their own bodies on the same slot: a query in one never returns the body of the other, before or after the other is disposed", async () => {
    const handleA = await createRealEngine({
      variant: "physics2d",
      maxEntities: 32,
      physicsHz: 60,
    });
    try {
      const physicsA = await openPhysics(handleA);
      const idA = ball(handleA, physicsA, 0, 0, 0.25);
      await handleA.advance(1, DT);
      const handleB = await createRealEngine({
        variant: "physics2d",
        maxEntities: 32,
        physicsHz: 60,
      });
      try {
        const physicsB = await openPhysics(handleB);
        // Engine B recycles slot 0: its body gets the slot of A's body, with another generation.
        handleB.engine.destroyEntity(handleB.engine.createEntity());
        const idB = ball(handleB, physicsB, 30, 0, 0.25);
        expect(idB).not.toBe(idA);
        await handleB.advance(1, DT);
        expect(physicsA.queryRadius(0, 0, 1)).toEqual([idA]);
        expect(physicsA.queryRadius(30, 0, 1)).toEqual([]);
        expect(physicsB.queryRadius(30, 0, 1)).toEqual([idB]);
        expect(physicsB.queryRadius(0, 0, 1)).toEqual([]);
      } finally {
        await handleB.dispose();
      }
      // Engine B is gone: its teardown must not have emptied the state of A.
      expect(physicsA.queryRadius(0, 0, 1)).toEqual([idA]);
    } finally {
      await handleA.dispose();
    }
  });
});
