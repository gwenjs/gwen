/**
 * `getBodyKind` answers the kind of the body an entity owns, `setKinematicPosition` and
 * `setKinematicPositionWithAngle` throw `PHYSICS2D:BODY_NOT_KINEMATIC` on a fixed or dynamic body,
 * and `createPhysicsKinematicSyncSystem` skips every entity that does not own a kinematic body.
 * Every case runs on the real `gwen-core` WASM, at 60 Hz.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError, type EntityId } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/index.js";
import { entityIndex } from "../../src/engine/engine-api.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import { createPhysicsKinematicSyncSystem } from "../../../physics2d/src/systems";
import { moveKinematicByVelocity } from "../../../physics2d/src/helpers/movement";
import type { BodyKind, Physics2DAPI } from "../../../physics2d/src/types";

const STEP = 1 / 60;

/** The two kinematic commands under test. */
const KINEMATIC = ["setKinematicPosition", "setKinematicPositionWithAngle"] as const;
type Kinematic = (typeof KINEMATIC)[number];

/** Each command on each kind it refuses. */
const REFUSED = KINEMATIC.flatMap((command) =>
  (["fixed", "dynamic"] as const).map((kind) => [command, kind] as const),
);

const Position2D = defineComponent({
  name: "PhysicsBodyKindPosition",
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

/** An entity with a body of `kind` at `(x, 0)`. */
function body(world: World, kind: BodyKind, x = 0): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, kind, x, 0);
  return id;
}

/** An entity with a `Position2D` at `(x, y)` and a body of `kind` at the origin. */
function positioned(world: World, x: number, y: number, kind: BodyKind): EntityId {
  const id = world.handle.engine.createEntity();
  world.handle.engine.addComponent(id, Position2D, { x, y });
  world.physics.addRigidBody(id, kind, 0, 0);
  return id;
}

/** Runs `command` on `id`, aimed at `(x, 0)` with angle 0. */
function send(world: World, command: Kinematic, id: EntityId, x: number): void {
  if (command === "setKinematicPosition") world.physics.setKinematicPosition(id, x, 0);
  else world.physics.setKinematicPositionWithAngle(id, x, 0, 0);
}

/** The `getBodyKind` of the service. */
function kindOf(world: World, id: EntityId): unknown {
  const fn: unknown = Reflect.get(world.physics, "getBodyKind");
  if (typeof fn !== "function") expect.fail("the physics2d service has no getBodyKind");
  return Reflect.apply(fn, world.physics, [id]);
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

/** Asserts that `err` is `PHYSICS2D:BODY_NOT_KINEMATIC` naming `operation`, `id` and `kind`. */
function expectNotKinematic(err: unknown, operation: Kinematic, id: EntityId, kind: string): void {
  const error = gwenError(err);
  expect(error.code).toBe("PHYSICS2D:BODY_NOT_KINEMATIC");
  expect(error.message).toContain(`${operation} rejected a ${kind} body of entity ${id}`);
  expect(error.message).toContain("only a kinematic body can be aimed.");
}

function bodyAt(world: World, id: EntityId): { x: number; y: number } {
  const position = world.physics.getPosition(id);
  if (position === null) throw new Error("expected a physics body");
  return { x: position.x, y: position.y };
}

const ORIGIN = { x: expect.closeTo(0, 2), y: expect.closeTo(0, 2) };

describe("physics2d body kind and the kinematic commands (real wasm)", () => {
  it.each(REFUSED)(
    "%s on a %s body throws PHYSICS2D:BODY_NOT_KINEMATIC naming the operation and the kind and leaves the body",
    async (command, kind) => {
      const world = await openWorld();
      const neighbour = body(world, "kinematic");
      const id = body(world, kind, 5);
      send(world, command, neighbour, 30);
      expectNotKinematic(
        capture(() => send(world, command, id, 40)),
        command,
        id,
        kind,
      );
      await world.handle.advance(2, STEP);
      expect(bodyAt(world, neighbour).x).toBeCloseTo(30, 2);
      expect(bodyAt(world, id).x).toBeCloseTo(5, 2);
    },
  );

  it("moveKinematicByVelocity on a dynamic body throws PHYSICS2D:BODY_NOT_KINEMATIC and on a kinematic body moves it", async () => {
    const world = await openWorld();
    const dynamic = body(world, "dynamic");
    const kinematic = body(world, "kinematic");
    const velocity = { x: 60, y: 0 };
    expectNotKinematic(
      capture(() => moveKinematicByVelocity(world.physics, dynamic, velocity, STEP)),
      "setKinematicPosition",
      dynamic,
      "dynamic",
    );
    moveKinematicByVelocity(world.physics, kinematic, velocity, STEP);
    await world.handle.advance(2, STEP);
    expect(bodyAt(world, kinematic).x).toBeCloseTo(1, 2);
    expect(bodyAt(world, dynamic)).toEqual(ORIGIN);
  });

  it("getBodyKind answers fixed, dynamic and kinematic for the owner, undefined for a live entity with no body and after removeBody, and the new kind after a body is added again", async () => {
    const world = await openWorld();
    const bare = world.handle.engine.createEntity();
    // Zero bodies, then one, then many.
    expect(kindOf(world, bare)).toBe(undefined);
    const fixed = body(world, "fixed");
    expect(kindOf(world, fixed)).toBe("fixed");
    const dynamic = body(world, "dynamic");
    const kinematic = body(world, "kinematic");
    expect([fixed, dynamic, kinematic, bare].map((id) => kindOf(world, id))).toEqual([
      "fixed",
      "dynamic",
      "kinematic",
      undefined,
    ]);
    world.physics.removeBody(dynamic);
    expect(kindOf(world, dynamic)).toBe(undefined);
    world.physics.addRigidBody(dynamic, "kinematic", 0, 0);
    expect(kindOf(world, dynamic)).toBe("kinematic");
  });

  it("getBodyKind of a destroyed entity throws PHYSICS2D:STALE_ENTITY naming getBodyKind, and the stale id of a recycled slot never answers the kind of the new owner", async () => {
    const world = await openWorld();
    const first = body(world, "dynamic");
    world.handle.engine.destroyEntity(first);
    const second = world.handle.engine.createEntity();
    expect(entityIndex(second)).toBe(entityIndex(first));
    expect(second).not.toBe(first);
    world.physics.addRigidBody(second, "kinematic", 0, 0);
    expect(kindOf(world, second)).toBe("kinematic");
    const error = gwenError(capture(() => kindOf(world, first)));
    expect(error.code).toBe("PHYSICS2D:STALE_ENTITY");
    expect(error.message).toContain("getBodyKind");
  });

  it("getBodyKind keeps each engine's own kinds: the same slot is kinematic in one engine and dynamic in the other", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const idA = body(a, "kinematic");
    const idB = body(b, "dynamic");
    expect(entityIndex(idA)).toBe(entityIndex(idB));
    expect(capture(() => send(a, "setKinematicPosition", idA, 10))).toBe(undefined);
    expectNotKinematic(
      capture(() => send(b, "setKinematicPosition", idB, 10)),
      "setKinematicPosition",
      idB,
      "dynamic",
    );
    expect([kindOf(a, idA), kindOf(b, idB)]).toEqual(["kinematic", "dynamic"]);
  });

  it("a held physics2d getBodyKind throws CORE:ENGINE_DISPOSED from its disposed bridge after stop()", async () => {
    const world = await openWorld();
    const id = body(world, "kinematic");
    // Stops the engine, then disposes the bridge the harness owns.
    await world.handle.dispose();
    for (let call = 0; call < 2; call += 1) {
      const error = gwenError(capture(() => kindOf(world, id)));
      expect(error.code).toBe("CORE:ENGINE_DISPOSED");
      expect(error.message).toContain("The WASM bridge was disposed by engine.stop().");
    }
  });

  it("createPhysicsKinematicSyncSystem moves every kinematic body in a frame that holds Position entities with a fixed or a dynamic body, and publishes no engine error", async () => {
    const world = await openWorld(true);
    // A fixed and a dynamic body sit before and after a kinematic body in creation order.
    const fixedBefore = positioned(world, 7, 7, "fixed");
    const dynamicBefore = positioned(world, 8, 8, "dynamic");
    const first = positioned(world, 10, 5, "kinematic");
    const fixedAfter = positioned(world, 9, 9, "fixed");
    const second = positioned(world, 20, 5, "kinematic");
    const dynamicAfter = positioned(world, 6, 6, "dynamic");
    await world.handle.advance(3, STEP);
    expect(world.errors).toEqual([]);
    expect([first, second].map((id) => bodyAt(world, id))).toEqual([
      { x: expect.closeTo(10, 2), y: expect.closeTo(5, 2) },
      { x: expect.closeTo(20, 2), y: expect.closeTo(5, 2) },
    ]);
    expect(
      [fixedBefore, dynamicBefore, fixedAfter, dynamicAfter].map((id) => bodyAt(world, id)),
    ).toEqual([ORIGIN, ORIGIN, ORIGIN, ORIGIN]);
    expectNotKinematic(
      capture(() => send(world, "setKinematicPosition", dynamicAfter, 0)),
      "setKinematicPosition",
      dynamicAfter,
      "dynamic",
    );
  });

  it("createPhysicsKinematicSyncSystem follows a body that is removed and added again with another kind, without an error", async () => {
    const world = await openWorld(true);
    const id = positioned(world, 25, 0, "kinematic");
    await world.handle.advance(2, STEP);
    expect(bodyAt(world, id).x).toBeCloseTo(25, 2);
    world.physics.removeBody(id);
    world.physics.addRigidBody(id, "dynamic", 0, 0);
    world.handle.engine.addComponent(id, Position2D, { x: 50, y: 0 });
    await world.handle.advance(2, STEP);
    expect(world.errors).toEqual([]);
    expect(bodyAt(world, id)).toEqual(ORIGIN);
    expectNotKinematic(
      capture(() => send(world, "setKinematicPosition", id, 0)),
      "setKinematicPosition",
      id,
      "dynamic",
    );
    world.physics.removeBody(id);
    world.physics.addRigidBody(id, "kinematic", 0, 0);
    await world.handle.advance(2, STEP);
    expect(world.errors).toEqual([]);
    expect(bodyAt(world, id).x).toBeCloseTo(50, 2);
    // Zero fixed or dynamic bodies: the kinematic body alone is synced, with no error.
    const lone = await openWorld(true);
    const only = positioned(lone, 15, 0, "kinematic");
    await lone.handle.advance(2, STEP);
    expect(lone.errors).toEqual([]);
    expect(bodyAt(lone, only).x).toBeCloseTo(15, 2);
  });
});
