/**
 * `setKinematicPosition` and `setKinematicPositionWithAngle` on a live entity with no rigid body
 * throw `PHYSICS2D:BODY_NOT_FOUND`, `hasBody` answers for the bodies of its own world, and
 * `createPhysicsKinematicSyncSystem` skips an entity with no body. Every case runs on the real
 * `gwen-core` WASM, at 60 Hz.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError, type EntityId } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/index.js";
import { entityIndex } from "../../src/engine/engine-api.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import { createPhysicsKinematicSyncSystem } from "../../../physics2d/src/systems";
import type { Physics2DAPI } from "../../../physics2d/src/types";

const STEP = 1 / 60;

/** The two kinematic commands under test. */
const KINEMATIC = ["setKinematicPosition", "setKinematicPositionWithAngle"] as const;
type Kinematic = (typeof KINEMATIC)[number];

const Position2D = defineComponent({
  name: "PhysicsKinematicNoBodyPosition",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  /** `level code` of every error or fatal event the engine published. */
  readonly errors: string[];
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

/** A real physics2d engine with no gravity, with the sync system when `sync`. */
async function openWorld(sync = false): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
    if (sync) {
      await handle.engine.use(createPhysicsKinematicSyncSystem({ positionComponent: Position2D }));
    }
    const world: World = { handle, physics: handle.engine.inject("physics2d"), errors: [] };
    handle.engine.errors.on((event) => {
      if (event.level === "error" || event.level === "fatal") {
        world.errors.push(`${event.level} ${event.code}`);
      }
    });
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** An entity with a kinematic body at `(x, 0)`. */
function kinematicBody(world: World, x = 0): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "kinematic", x, 0);
  return id;
}

/** An entity with a `Position2D` at `(x, y)` and, when `body`, a kinematic body at the origin. */
function positioned(world: World, x: number, y: number, body: boolean): EntityId {
  const id = world.handle.engine.createEntity();
  world.handle.engine.addComponent(id, Position2D, { x, y });
  if (body) world.physics.addRigidBody(id, "kinematic", 0, 0);
  return id;
}

/** Runs `command` on `id`, aimed at `(x, 0)` with angle 0. */
function send(world: World, command: Kinematic, id: EntityId, x: number): void {
  if (command === "setKinematicPosition") world.physics.setKinematicPosition(id, x, 0);
  else world.physics.setKinematicPositionWithAngle(id, x, 0, 0);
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

/** Asserts that `command` on `id` throws `PHYSICS2D:BODY_NOT_FOUND` naming the command. */
function expectNoBody(world: World, command: Kinematic, id: EntityId, x = 0): void {
  const error = gwenError(capture(() => send(world, command, id, x)));
  expect(error.code).toBe("PHYSICS2D:BODY_NOT_FOUND");
  expect(error.message).toContain(`${command} rejected an entity with no rigid body.`);
}

/** The `hasBody` of the service. */
function owns(world: World, id: EntityId): boolean {
  return world.physics.hasBody(id);
}

function bodyAt(world: World, id: EntityId): { x: number; y: number } {
  const position = world.physics.getPosition(id);
  if (position === null) throw new Error("expected a physics body");
  return { x: position.x, y: position.y };
}

describe("physics2d kinematic commands and the sync system on an entity with no body (real wasm)", () => {
  it.each(KINEMATIC)(
    "%s on a live entity with no body throws PHYSICS2D:BODY_NOT_FOUND naming the operation",
    async (command) => {
      const world = await openWorld();
      const id = world.handle.engine.createEntity();
      // (0, 0) is a valid aim: only the missing body is refused.
      expectNoBody(world, command, id, 0);
    },
  );

  it("a body removed by removeBody makes both kinematic commands throw PHYSICS2D:BODY_NOT_FOUND, and a body added again answers them", async () => {
    const world = await openWorld();
    const id = kinematicBody(world);
    for (const command of KINEMATIC)
      expect(capture(() => send(world, command, id, 0))).toBe(undefined);
    world.physics.removeBody(id);
    for (const command of KINEMATIC) expectNoBody(world, command, id, 0);
    world.physics.addRigidBody(id, "kinematic", 0, 0);
    world.physics.setKinematicPosition(id, 40, 0);
    await world.handle.advance(2, STEP);
    expect(bodyAt(world, id).x).toBeCloseTo(40, 2);
  });

  it("a bad value on an entity with no body throws PHYSICS2D:BODY_NOT_FOUND, the entity is checked before the value", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    for (const command of KINEMATIC) {
      expectNoBody(world, command, id, Number.NaN);
      expectNoBody(world, command, id, Number.POSITIVE_INFINITY);
    }
    expect(world.physics.getPosition(id)).toBe(null);
    expect(world.physics.getSensorState(id, 1)).toEqual({ contactCount: 0, isActive: false });
    expect(capture(() => world.physics.updateSensorState(id, 1, true))).toBe(undefined);
    expect(capture(() => world.physics.removeBody(id))).toBe(undefined);
  });

  it("a destroyed entity throws PHYSICS2D:STALE_ENTITY and not PHYSICS2D:BODY_NOT_FOUND for both kinematic commands", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    for (const command of KINEMATIC) expectNoBody(world, command, id, 0);
    world.handle.engine.destroyEntity(id);
    for (const command of KINEMATIC) {
      const error = gwenError(capture(() => send(world, command, id, 0)));
      expect(error.code).toBe("PHYSICS2D:STALE_ENTITY");
      expect(error.message).toContain(command);
    }
    let answer: boolean | undefined;
    expect(capture(() => (answer = owns(world, id)))).toBe(undefined);
    expect(answer).toBe(false);
  });

  it("two engines keep their own bodies: the same slot throws in the engine with no body and answers in the other", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const idA = kinematicBody(a);
    const idB = b.handle.engine.createEntity();
    expect(entityIndex(idA)).toBe(entityIndex(idB));
    for (const command of KINEMATIC) {
      expect(capture(() => send(a, command, idA, 0))).toBe(undefined);
      expectNoBody(b, command, idB, 0);
    }
  });

  it("hasBody is true for the entity that owns a body, false for a live entity with no body, false after removeBody, true after a new body", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    expect(owns(world, id)).toBe(false);
    world.physics.addRigidBody(id, "kinematic", 0, 0);
    expect(owns(world, id)).toBe(true);
    world.physics.removeBody(id);
    expect(owns(world, id)).toBe(false);
    world.physics.addRigidBody(id, "dynamic", 0, 0);
    expect(owns(world, id)).toBe(true);
  });

  it("hasBody is false for the stale id of a recycled slot while the new id owns a body, and each engine answers for its own bodies", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const first = kinematicBody(a);
    a.handle.engine.destroyEntity(first);
    const second = a.handle.engine.createEntity();
    expect(entityIndex(second)).toBe(entityIndex(first));
    expect(second).not.toBe(first);
    a.physics.addRigidBody(second, "kinematic", 0, 0);
    expect(owns(a, second)).toBe(true);
    let stale: boolean | undefined;
    expect(capture(() => (stale = owns(a, first)))).toBe(undefined);
    expect(stale).toBe(false);
    const other = b.handle.engine.createEntity();
    expect(entityIndex(other)).toBe(entityIndex(second));
    expect(owns(b, other)).toBe(false);
  });

  it("a held physics2d hasBody throws CORE:ENGINE_DISPOSED from its disposed bridge after stop()", async () => {
    const world = await openWorld();
    const id = kinematicBody(world);
    // Stops the engine, then disposes the bridge the harness owns.
    await world.handle.dispose();
    for (let call = 0; call < 2; call += 1) {
      const error = gwenError(capture(() => owns(world, id)));
      expect(error.code).toBe("CORE:ENGINE_DISPOSED");
      expect(error.message).toContain("The WASM bridge was disposed by engine.stop().");
    }
  });

  it("createPhysicsKinematicSyncSystem moves every kinematic body in a frame that holds Position entities with no body, and publishes no engine error", async () => {
    const world = await openWorld(true);
    // A body-less entity sits before and after a body in creation order.
    const first = positioned(world, 10, 5, true);
    const bodyless = positioned(world, 7, 7, false);
    const second = positioned(world, 20, 5, true);
    positioned(world, 8, 8, false);
    const third = positioned(world, 30, 5, true);
    await world.handle.advance(3, STEP);
    expect(world.errors).toEqual([]);
    expect([first, second, third].map((id) => bodyAt(world, id))).toEqual([
      { x: expect.closeTo(10, 2), y: expect.closeTo(5, 2) },
      { x: expect.closeTo(20, 2), y: expect.closeTo(5, 2) },
      { x: expect.closeTo(30, 2), y: expect.closeTo(5, 2) },
    ]);
    expectNoBody(world, "setKinematicPosition", bodyless);
  });

  it("createPhysicsKinematicSyncSystem starts moving an entity when its body is added, and skips it again after removeBody without an error", async () => {
    const world = await openWorld(true);
    const id = positioned(world, 25, 0, false);
    await world.handle.advance(2, STEP);
    expect(world.errors).toEqual([]);
    expect(owns(world, id)).toBe(false);
    world.physics.addRigidBody(id, "kinematic", 0, 0);
    await world.handle.advance(2, STEP);
    expect(bodyAt(world, id).x).toBeCloseTo(25, 2);
    world.physics.removeBody(id);
    world.handle.engine.addComponent(id, Position2D, { x: 50, y: 0 });
    await world.handle.advance(2, STEP);
    expect(world.errors).toEqual([]);
    expectNoBody(world, "setKinematicPosition", id);
    // Zero body-less entities: the body alone is synced, with no error.
    const lone = await openWorld(true);
    const body = positioned(lone, 15, 0, true);
    await lone.handle.advance(2, STEP);
    expect(lone.errors).toEqual([]);
    expect(bodyAt(lone, body).x).toBeCloseTo(15, 2);
  });
});
