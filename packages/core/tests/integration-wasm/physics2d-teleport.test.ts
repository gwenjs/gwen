/**
 * `physics.teleportBody(entityId, x, y)` moves a body at once and keeps its rotation and
 * velocity, and the world refuses a position it cannot hold. Every case runs on the real
 * `gwen-core` WASM, at 60 Hz.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError, type EntityId } from "@gwenjs/schema";

import { GwenWasmError } from "../../src/index.js";
import { entityIndex } from "../../src/engine/engine-api.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DErrorCodes } from "../../../physics2d/src/errors";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { BodyKind, Physics2DAPI, Physics2DConfig } from "../../../physics2d/src/types";

const STEP = 1 / 60;
const NO_GRAVITY: Physics2DConfig = { gravity: { x: 0, y: 0 } };
const EXTENT = 1e7;

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
}

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0, opened.length)) await handle.dispose();
});

/** A started physics2d engine. Released in `afterEach`. */
async function openWorld(config: Physics2DConfig = {}): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let started = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, ...config }));
    opened.push(handle);
    started = true;
    return { handle, physics: handle.engine.inject("physics2d") };
  } finally {
    if (!started) await handle.dispose();
  }
}

/** An entity with a body of `kind` at `(x, y)` and a one-unit box. */
function bodyAt(world: World, kind: BodyKind, x: number, y: number): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, kind, x, y, { fixedRotation: true });
  world.physics.addBoxCollider(id, 0.5, 0.5);
  return id;
}

function position(world: World, id: EntityId): { x: number; y: number; rotation: number } {
  const found = world.physics.getPosition(id);
  if (found === null) throw new Error("expected a physics body");
  return found;
}

/** The world position of the transform node of `id`, read from the WASM. */
function node(world: World, id: EntityId): { x: number; y: number } {
  const wasm = world.handle.bridge.engine();
  return {
    x: wasm.get_entity_world_x(entityIndex(id)),
    y: wasm.get_entity_world_y(entityIndex(id)),
  };
}

/** `teleportBody`, after an assertion that it exists: a missing method fails on the assertion. */
function teleport(world: World, id: EntityId, x: number, y: number): void {
  expect(typeof world.physics.teleportBody, "teleportBody is missing").toBe("function");
  world.physics.teleportBody(id, x, y);
}

function capture(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

function gwenError(err: unknown): GwenError {
  expect(err).toBeInstanceOf(GwenError);
  if (!(err instanceof GwenError)) throw new Error("expected GwenError");
  return err;
}

function wasmError(err: unknown): GwenWasmError {
  expect(err).toBeInstanceOf(GwenWasmError);
  if (!(err instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
  return err;
}

describe("physics2d teleportBody through the real WASM", () => {
  it("teleportBody moves a dynamic body at once, keeps its velocity and writes the transform at the next step", async () => {
    const world = await openWorld(NO_GRAVITY);
    const id = bodyAt(world, "dynamic", 10, 10);
    world.physics.setLinearVelocity(id, 30, 0);
    // A turned body: a kinematic aim at 0.5 rad, reached by the first step.
    const turned = world.handle.engine.createEntity();
    world.physics.addRigidBody(turned, "kinematic", 0, 0);
    world.physics.addBoxCollider(turned, 0.5, 0.5);
    world.physics.setKinematicPositionWithAngle(turned, 0, 0, 0.5);
    await world.handle.advance(1, STEP);
    expect(position(world, turned).rotation).toBeCloseTo(0.5, 3);
    teleport(world, id, 100, 200);
    expect(position(world, id).x).toBeCloseTo(100, 3);
    expect(position(world, id).y).toBeCloseTo(200, 3);
    expect(world.physics.getLinearVelocity(id)?.x).toBeCloseTo(30, 3);
    // The node is placed by the call, before any step.
    expect(node(world, id)).toEqual({ x: 100, y: 200 });
    teleport(world, turned, 50, 60);
    expect(position(world, turned)).toEqual({
      x: 50,
      y: 60,
      rotation: expect.closeTo(0.5, 3),
    });
    await world.handle.advance(1, STEP);
    // The body carried its velocity from the new place: 30 units/s for one step.
    expect(node(world, id).x).toBeCloseTo(100.5, 2);
    expect(node(world, id).y).toBeCloseTo(200, 3);
  });

  it("teleportBody moves a fixed body and its collider: a box dropped on the new place lands on it", async () => {
    const world = await openWorld();
    const floor = bodyAt(world, "fixed", 0, 0);
    teleport(world, floor, 400, -300);
    const probe = bodyAt(world, "dynamic", 400, -500);
    await world.handle.advance(180, STEP);
    // The floor is a one-unit box centred at -300 and the probe is a one-unit box.
    expect(position(world, probe).y).toBeCloseTo(-301, 0);
    expect(node(world, floor).x).toBeCloseTo(400, 3);
  });

  it("teleportBody on a kinematic body is instant while setKinematicPosition is the next-step target", async () => {
    const world = await openWorld(NO_GRAVITY);
    const id = bodyAt(world, "kinematic", 0, 0);
    teleport(world, id, 70, 80);
    expect(position(world, id).x).toBeCloseTo(70, 3);
    world.physics.setKinematicPosition(id, 90, 80);
    // The aim is only reached by the step.
    expect(position(world, id).x).toBeCloseTo(70, 3);
    await world.handle.advance(1, STEP);
    expect(position(world, id).x).toBeCloseTo(90, 3);
  });

  it("a second teleportBody in the same frame wins", async () => {
    const world = await openWorld(NO_GRAVITY);
    const id = bodyAt(world, "dynamic", 0, 0);
    teleport(world, id, 10, 10);
    teleport(world, id, -20, 30);
    await world.handle.advance(1, STEP);
    expect(node(world, id).x).toBeCloseTo(-20, 3);
    expect(node(world, id).y).toBeCloseTo(30, 3);
  });

  it("teleportBody before the first step sets the start pose of a body that takes its transform", async () => {
    const world = await openWorld(NO_GRAVITY);
    const id = world.handle.engine.createEntity();
    world.physics.addRigidBody(id, "dynamic");
    world.physics.addBoxCollider(id, 0.5, 0.5);
    teleport(world, id, 100, 200);
    await world.handle.advance(1, STEP);
    expect(position(world, id).x).toBeCloseTo(100, 3);
    expect(position(world, id).y).toBeCloseTo(200, 3);
  });

  it.each([
    [0, 0],
    [EXTENT, -EXTENT],
  ])("teleportBody to %s, %s is accepted", async (x, y) => {
    const world = await openWorld(NO_GRAVITY);
    const id = bodyAt(world, "dynamic", 5, 5);
    expect(capture(() => teleport(world, id, x, y))).toBeUndefined();
    expect(position(world, id).x).toBe(x);
    expect(position(world, id).y).toBe(y);
  });

  it.each([
    ["x", Number.NaN, 0, "NaN"],
    ["x", Number.POSITIVE_INFINITY, 0, "inf"],
    ["x", Number.NEGATIVE_INFINITY, 0, "-inf"],
    ["x", EXTENT + 1, 0, "10000001"],
    ["y", 0, Number.NaN, "NaN"],
    ["y", 0, -EXTENT - 1, "-10000001"],
  ])(
    "teleportBody refuses the %s of (%s, %s) with PHYSICS2D:INVALID_POSITION and keeps the body",
    async (field, x, y, shown) => {
      const world = await openWorld(NO_GRAVITY);
      const id = bodyAt(world, "dynamic", 4, 5);
      const error = wasmError(capture(() => teleport(world, id, x, y)));
      expect(error.code).toBe(Physics2DErrorCodes.INVALID_POSITION);
      expect(error.code).toBe("PHYSICS2D:INVALID_POSITION");
      expect(error.exportName).toBe("physics_teleport_body");
      expect(error.message).toContain(
        `physics2d teleport field ${field} is ${shown}; it must be finite and within ±MAX_WORLD_EXTENT`,
      );
      expect(position(world, id).x).toBeCloseTo(4, 3);
      expect(position(world, id).y).toBeCloseTo(5, 3);
    },
  );

  it("a refused teleportBody does not poison the engine: the next teleport works and the next advance steps", async () => {
    const world = await openWorld(NO_GRAVITY);
    const id = bodyAt(world, "dynamic", 4, 5);
    wasmError(capture(() => teleport(world, id, Number.NaN, 0)));
    teleport(world, id, 8, 9);
    await world.handle.advance(1, STEP);
    expect(node(world, id).x).toBeCloseTo(8, 3);
  });

  it("teleportBody on an entity that is not alive throws PHYSICS2D:STALE_ENTITY", async () => {
    const world = await openWorld(NO_GRAVITY);
    const id = bodyAt(world, "dynamic", 0, 0);
    world.handle.engine.destroyEntity(id);
    const error = gwenError(capture(() => teleport(world, id, 1, 1)));
    expect(error.code).toBe("PHYSICS2D:STALE_ENTITY");
    expect(error.message).toContain("teleportBody");
  });

  it("teleportBody on a live entity with no body throws PHYSICS2D:BODY_NOT_FOUND, even for a bad position", async () => {
    const world = await openWorld(NO_GRAVITY);
    const id = world.handle.engine.createEntity();
    for (const x of [1, Number.NaN]) {
      const error = gwenError(capture(() => teleport(world, id, x, 1)));
      expect(error.code).toBe("PHYSICS2D:BODY_NOT_FOUND");
      expect(error.message).toContain("teleportBody rejected an entity with no rigid body.");
    }
  });

  it("two engines teleport their own bodies: the same entity slot in each keeps its own pose", async () => {
    const a = await openWorld(NO_GRAVITY);
    const b = await openWorld(NO_GRAVITY);
    const idA = bodyAt(a, "dynamic", 0, 0);
    const idB = bodyAt(b, "dynamic", 0, 0);
    expect(entityIndex(idA)).toBe(entityIndex(idB));
    teleport(a, idA, 100, 0);
    teleport(b, idB, -100, 0);
    expect(position(a, idA).x).toBeCloseTo(100, 3);
    expect(position(b, idB).x).toBeCloseTo(-100, 3);
  });

  it("a body removed and added again in the same slot teleports again", async () => {
    const world = await openWorld(NO_GRAVITY);
    const id = bodyAt(world, "dynamic", 0, 0);
    teleport(world, id, 50, 0);
    world.physics.removeBody(id);
    expect(gwenError(capture(() => teleport(world, id, 1, 1))).code).toBe(
      "PHYSICS2D:BODY_NOT_FOUND",
    );
    world.physics.addRigidBody(id, "dynamic", 0, 0);
    teleport(world, id, 60, 0);
    expect(position(world, id).x).toBeCloseTo(60, 3);
  });
});
