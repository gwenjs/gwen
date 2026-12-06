/**
 * `getPosition` and `getLinearVelocity` fill and return the object the caller passes, read the
 * engine's own WASM read scratch, and keep reading it after linear memory grows.
 * Every case runs on the real `gwen-core` WASM, at 60 Hz.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { EntityId } from "@gwenjs/schema";

import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI, Physics2DPose } from "../../../physics2d/src/types";

const STEP = 1 / 60;

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
}

const opened: World[] = [];

/** Every world a case opened is released. The first error is thrown after the loop. */
afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  const errors: unknown[] = [];
  for (const world of worlds) {
    try {
      await world.handle.dispose();
    } catch (err: unknown) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
});

/** A real physics2d engine with no gravity, so a body only moves when the test moves it. */
async function openWorld(): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
    const world: World = { handle, physics: handle.engine.inject("physics2d") };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** A kinematic body stepped to `(x, y)` at `angle`. */
async function posed(world: World, x: number, y: number, angle: number): Promise<EntityId> {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "kinematic", 0, 0);
  world.physics.setKinematicPositionWithAngle(id, x, y, angle);
  await world.handle.advance(1, STEP);
  return id;
}

/** A dynamic body at `(x, y)` moving at `(vx, vy)`. No step runs after the writes. */
function moving(world: World, x: number, y: number, vx: number, vy: number): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "dynamic", x, y);
  world.physics.setLinearVelocity(id, vx, vy);
  return id;
}

/** A copy of `pose` rounded to 1e-4, so a comparison tolerates the f32 angle round trip. */
function rounded(pose: Physics2DPose | null): Physics2DPose | null {
  if (pose === null) return null;
  const r4 = (value: number): number => Math.round(value * 1e4) / 1e4;
  return { x: r4(pose.x), y: r4(pose.y), rotation: r4(pose.rotation) };
}

describe("physics2d reads into a caller object", () => {
  it("getPosition fills and returns out, and answers a fresh object without it", async () => {
    const world = await openWorld();
    const id = await posed(world, 3, -4, 0.5);
    const out = { x: 9, y: 9, rotation: 9 };

    const filled = world.physics.getPosition(id, out);
    const first = world.physics.getPosition(id);
    const second = world.physics.getPosition(id);

    expect(filled).toBe(out);
    expect(rounded(out)).toEqual({ x: 3, y: -4, rotation: 0.5 });
    expect(first).not.toBe(out);
    expect(first).not.toBe(second);
    expect(second).toEqual(first);
    expect(rounded(first)).toEqual({ x: 3, y: -4, rotation: 0.5 });
  });

  it("getLinearVelocity fills and returns out, and answers a fresh object without it", async () => {
    const world = await openWorld();
    const id = moving(world, 0, 0, 2.5, -1.5);
    const out = { x: 9, y: 9 };

    const filled = world.physics.getLinearVelocity(id, out);
    const first = world.physics.getLinearVelocity(id);
    const second = world.physics.getLinearVelocity(id);

    expect(filled).toBe(out);
    expect(out).toEqual({ x: 2.5, y: -1.5 });
    expect(first).not.toBe(out);
    expect(first).not.toBe(second);
    expect(second).toEqual(first);
    expect(first).toEqual({ x: 2.5, y: -1.5 });
  });

  it("answers null and leaves out as it was for an entity with no body", async () => {
    const world = await openWorld();
    const id = moving(world, 5, 6, 1, 2);
    const bare = world.handle.engine.createEntity();
    const removed = moving(world, 7, 8, 3, 4);
    world.physics.removeBody(removed);
    const pose = { x: 0, y: 0, rotation: 0 };
    const velocity = { x: 0, y: 0 };
    world.physics.getPosition(id, pose);
    world.physics.getLinearVelocity(id, velocity);

    expect(pose).toEqual({ x: 5, y: 6, rotation: 0 });
    expect(velocity).toEqual({ x: 1, y: 2 });
    for (const target of [bare, removed]) {
      expect(world.physics.getPosition(target, pose)).toBeNull();
      expect(world.physics.getLinearVelocity(target, velocity)).toBeNull();
    }
    expect(pose).toEqual({ x: 5, y: 6, rotation: 0 });
    expect(velocity).toEqual({ x: 1, y: 2 });
  });

  it("reads each engine's own body when two engines read in turn", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const idA = moving(a, 1, 2, 10, 20);
    const idB = moving(b, -3, -4, -30, -40);
    const pose = { x: 0, y: 0, rotation: 0 };
    const velocity = { x: 0, y: 0 };
    const seen: unknown[] = [];

    for (let round = 0; round < 2; round++) {
      a.physics.getPosition(idA, pose);
      seen.push({ ...pose });
      b.physics.getPosition(idB, pose);
      seen.push({ ...pose });
      a.physics.getLinearVelocity(idA, velocity);
      seen.push({ ...velocity });
      b.physics.getLinearVelocity(idB, velocity);
      seen.push({ ...velocity });
    }

    const once = [
      { x: 1, y: 2, rotation: 0 },
      { x: -3, y: -4, rotation: 0 },
      { x: 10, y: 20 },
      { x: -30, y: -40 },
    ];
    expect(seen).toEqual([...once, ...once]);
  });

  it("reads the moved body after linear memory grows", async () => {
    const world = await openWorld();
    const id = moving(world, 1, 1, 1, 1);
    const pose = { x: 0, y: 0, rotation: 0 };
    const velocity = { x: 0, y: 0 };
    world.physics.getPosition(id, pose);
    world.physics.getLinearVelocity(id, velocity);
    const memory = world.handle.bridge.getLinearMemory();
    const before = memory?.buffer.byteLength ?? 0;

    memory?.grow(1);
    world.physics.teleportBody(id, 12, -7);
    world.physics.setLinearVelocity(id, -6, 3);
    world.physics.getPosition(id, pose);
    world.physics.getLinearVelocity(id, velocity);

    expect(memory?.buffer.byteLength).toBeGreaterThan(before);
    expect(pose).toEqual({ x: 12, y: -7, rotation: 0 });
    expect(velocity).toEqual({ x: -6, y: 3 });
  });
});
