/**
 * `setKinematicPosition` throws `PHYSICS3D:BODY_NOT_KINEMATIC` on a fixed or dynamic body instead
 * of returning `true` while the body stays put, `moveKinematicByVelocity` throws the same code,
 * and `createPhysicsKinematicSyncSystem` keeps skipping a body that is not kinematic.
 * `useKinematicBody` publishes the same code from `onBeforeUpdate` after `setBodyKind`,
 * and `moveTo` throws it to the caller.
 * Every case runs on the real `gwen-core` WASM, at 60 Hz, with no gravity.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError, type EntityId } from "@gwenjs/schema";

import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { defineComponent, Types, type EngineErrorPayload } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import * as Physics3D from "../../src/index";
import { Physics3DPlugin } from "../../src/plugin/index";
import { createPhysicsKinematicSyncSystem } from "../../src/systems";
import { moveKinematicByVelocity } from "../../src/helpers/movement";
import type { BodyKind } from "../../src/types/bodies";
import type { Physics3DAPI } from "../../src/types/api";

const STEP = 1 / 60;
const ROTATION = { x: 0, y: 0, z: 0, w: 1 };

const Position3D = defineComponent({
  name: "Physics3dBodyKindPosition",
  schema: { x: Types.f32, y: Types.f32, z: Types.f32 },
  defaults: { x: 0, y: 0, z: 0 },
});

const KinematicSwitchMarker = defineComponent({
  name: "Physics3dKinematicSwitchMarker",
  schema: { v: Types.u32 },
});

const KinematicSwitchPrefab = definePrefab([{ def: KinematicSwitchMarker, defaults: { v: 1 } }]);

interface KinematicSwitch {
  readonly id: EntityId;
  setVelocity(vx: number, vy: number, vz: number): void;
  moveTo(x: number, y: number, z: number): void;
}

const KinematicSwitchActor = defineActor(
  "Physics3dKinematicSwitch",
  KinematicSwitchPrefab,
  (): KinematicSwitch => {
    const id = useEntityId();
    const body = Physics3D.useKinematicBody();
    return {
      id,
      setVelocity(vx, vy, vz) {
        body.setVelocity(vx, vy, vz);
      },
      moveTo(x, y, z) {
        body.moveTo(x, y, z);
      },
    };
  },
);

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics3DAPI;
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

/** A real physics3d engine with no gravity, with the sync system when `sync`. */
async function openWorld(sync = false): Promise<World> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 }, maxEntities: 32 }));
    if (sync) {
      await handle.engine.use(
        createPhysicsKinematicSyncSystem({ positionComponent: Position3D })(),
      );
    }
    const world: World = { handle, physics: handle.engine.inject("physics3d"), errors: [] };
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

/** An entity with a body of `kind` at `(x, 0, 0)`. */
function body(world: World, kind: BodyKind, x = 0): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.createBody(id, { kind, initialPosition: { x, y: 0, z: 0 } });
  return id;
}

/** An entity with a `Position3D` at `(x, 0, 0)` and a body of `kind` at the origin. */
function positioned(world: World, x: number, kind: BodyKind): EntityId {
  const id = world.handle.engine.createEntity();
  world.handle.engine.addComponent(id, Position3D, { x, y: 0, z: 0 });
  world.physics.createBody(id, { kind, initialPosition: { x: 0, y: 0, z: 0 } });
  return id;
}

/** Aims `id` at `(x, 0, 0)` and returns what the service answered. */
function aim(world: World, id: EntityId, x: number): boolean {
  return world.physics.setKinematicPosition(id, { x, y: 0, z: 0 }, ROTATION);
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

/** A constructor of {@link GwenError}, narrowed without a cast. */
function isErrorConstructor(value: unknown): value is new (...args: never[]) => GwenError {
  return typeof value === "function";
}

/** Asserts that `err` is `PHYSICS3D:BODY_NOT_KINEMATIC` naming `operation`, `id` and `kind`. */
function expectNotKinematic(err: unknown, operation: string, id: EntityId, kind: string): void {
  const error = gwenError(err);
  const ctor: unknown =
    "Physics3DBodyNotKinematicError" in Physics3D
      ? Physics3D.Physics3DBodyNotKinematicError
      : undefined;
  expect(typeof ctor).toBe("function");
  if (!isErrorConstructor(ctor)) throw new Error("expected Physics3DBodyNotKinematicError");
  expect(error).toBeInstanceOf(ctor);
  expect(error.code).toBe("PHYSICS3D:BODY_NOT_KINEMATIC");
  expect(error.name).toBe("Physics3DBodyNotKinematicError");
  expect(error.message).toContain(`${operation} rejected a ${kind} body of entity ${id}`);
  expect(error.message).toContain("only a kinematic body can be aimed.");
  expect("entityId" in error ? error.entityId : undefined).toBe(id);
  expect("operation" in error ? error.operation : undefined).toBe(operation);
  expect("kind" in error ? error.kind : undefined).toBe(kind);
}

function bodyX(world: World, id: EntityId): number {
  const state = world.physics.getBodyState(id);
  if (state === undefined) throw new Error("expected a physics body");
  return state.position.x;
}

describe("physics3d setKinematicPosition on a body that is not kinematic (real wasm)", () => {
  it.each(["dynamic", "fixed"] as const)(
    "setKinematicPosition on a %s body throws PHYSICS3D:BODY_NOT_KINEMATIC naming the operation and the kind, leaves the body, and still aims a kinematic neighbour",
    async (kind) => {
      const world = await openWorld();
      const neighbour = body(world, "kinematic");
      const id = body(world, kind, 5);
      expect(aim(world, neighbour, 30)).toBe(true);
      expectNotKinematic(
        capture(() => aim(world, id, 40)),
        "setKinematicPosition",
        id,
        kind,
      );
      await world.handle.advance(2, STEP);
      expect(bodyX(world, neighbour)).toBeCloseTo(30, 2);
      expect(bodyX(world, id)).toBeCloseTo(5, 2);
    },
  );

  it("the kind follows setBodyKind both ways: a dynamic body turned kinematic is aimed, a kinematic body turned dynamic throws", async () => {
    const world = await openWorld();
    const id = body(world, "dynamic");
    expectNotKinematic(
      capture(() => aim(world, id, 10)),
      "setKinematicPosition",
      id,
      "dynamic",
    );
    expect(world.physics.setBodyKind(id, "kinematic")).toBe(true);
    expect(aim(world, id, 10)).toBe(true);
    await world.handle.advance(2, STEP);
    expect(bodyX(world, id)).toBeCloseTo(10, 2);
    expect(world.physics.setBodyKind(id, "dynamic")).toBe(true);
    expectNotKinematic(
      capture(() => aim(world, id, 20)),
      "setKinematicPosition",
      id,
      "dynamic",
    );
    await world.handle.advance(2, STEP);
    expect(bodyX(world, id)).toBeCloseTo(10, 2);
  });

  it("a destroyed entity that had a dynamic body throws PHYSICS3D:STALE_ENTITY, a live entity with no body returns false, and a dynamic body throws PHYSICS3D:BODY_NOT_KINEMATIC", async () => {
    const world = await openWorld();
    const bare = world.handle.engine.createEntity();
    const gone = body(world, "dynamic");
    expect(world.handle.engine.destroyEntity(gone)).toBe(true);
    const dynamic = body(world, "dynamic");
    expect(aim(world, bare, 1)).toBe(false);
    expect(gwenError(capture(() => aim(world, gone, 1))).code).toBe("PHYSICS3D:STALE_ENTITY");
    expect(gwenError(capture(() => aim(world, dynamic, 1))).code).toBe(
      "PHYSICS3D:BODY_NOT_KINEMATIC",
    );
  });

  it("two engines keep their own kinds: the same entity id is aimed in one world and refused in the other", async () => {
    const first = await openWorld();
    const second = await openWorld();
    const a = body(first, "kinematic");
    const b = body(second, "dynamic");
    expect(b).toBe(a);
    expect(aim(first, a, 12)).toBe(true);
    expectNotKinematic(
      capture(() => aim(second, b, 12)),
      "setKinematicPosition",
      b,
      "dynamic",
    );
    await first.handle.advance(2, STEP);
    await second.handle.advance(2, STEP);
    expect(bodyX(first, a)).toBeCloseTo(12, 2);
    expect(bodyX(second, b)).toBeCloseTo(0, 2);
  });

  it("moveKinematicByVelocity on a dynamic body throws PHYSICS3D:BODY_NOT_KINEMATIC and on a kinematic body moves it", async () => {
    const world = await openWorld();
    const dynamic = body(world, "dynamic");
    const kinematic = body(world, "kinematic");
    const velocity = { x: 60, y: 0, z: 0 };
    const origin = { x: 0, y: 0, z: 0 };
    expectNotKinematic(
      capture(() =>
        moveKinematicByVelocity(world.physics, dynamic, origin, ROTATION, velocity, STEP),
      ),
      "setKinematicPosition",
      dynamic,
      "dynamic",
    );
    moveKinematicByVelocity(world.physics, kinematic, origin, ROTATION, velocity, STEP);
    await world.handle.advance(2, STEP);
    expect(bodyX(world, kinematic)).toBeCloseTo(1, 2);
    expect(bodyX(world, dynamic)).toBeCloseTo(0, 2);
  });

  it("the kinematic sync skips a dynamic body and publishes no error, syncs a kinematic one, while a direct call on the dynamic body throws", async () => {
    const world = await openWorld(true);
    const kinematic = positioned(world, 5, "kinematic");
    const dynamic = positioned(world, 7, "dynamic");
    expectNotKinematic(
      capture(() => aim(world, dynamic, 7)),
      "setKinematicPosition",
      dynamic,
      "dynamic",
    );
    await world.handle.advance(2, STEP);
    expect(world.errors).toEqual([]);
    expect(bodyX(world, kinematic)).toBeCloseTo(5, 2);
    expect(bodyX(world, dynamic)).toBeCloseTo(0, 2);
  });

  /** The actor installed on `world`, spawned once. */
  async function kinematicActor(world: World): Promise<KinematicSwitch> {
    await world.handle.engine.use(KinematicSwitchActor._plugin);
    const id = KinematicSwitchActor._plugin.spawn();
    const api = KinematicSwitchActor._instances.get(id)?.api;
    if (api === undefined) throw new Error("expected the kinematic actor");
    return api;
  }

  it("useKinematicBody onBeforeUpdate after setBodyKind dynamic publishes PHYSICS3D:BODY_NOT_KINEMATIC naming the entity and dynamic", async () => {
    const world = await openWorld();
    const api = await kinematicActor(world);
    const events: EngineErrorPayload[] = [];
    const off = world.handle.engine.hooks.hook("engine:error", (payload) => {
      events.push(payload);
    });
    try {
      api.setVelocity(3, 0, 0);
      expect(world.physics.setBodyKind(api.id, "dynamic")).toBe(true);
      await world.handle.advance(1, STEP);
    } finally {
      off();
    }
    const cause = events.find((event) => {
      const nested: unknown = event.cause;
      return nested instanceof GwenError && nested.code === "PHYSICS3D:BODY_NOT_KINEMATIC";
    })?.cause;
    expectNotKinematic(cause, "setKinematicPosition", api.id, "dynamic");
  });

  it("useKinematicBody moveTo after setBodyKind dynamic throws PHYSICS3D:BODY_NOT_KINEMATIC naming the entity and dynamic", async () => {
    const world = await openWorld();
    const api = await kinematicActor(world);
    expect(world.physics.setBodyKind(api.id, "dynamic")).toBe(true);
    expectNotKinematic(
      capture(() => api.moveTo(4, 0, 0)),
      "setKinematicPosition",
      api.id,
      "dynamic",
    );
  });
});
