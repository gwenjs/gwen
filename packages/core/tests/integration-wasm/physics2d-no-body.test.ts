/**
 * `setLinearDamping`, `applyImpulse` and `setLinearVelocity` on a live entity with no rigid body
 * throw `PHYSICS2D:BODY_NOT_FOUND`, like `teleportBody`. A disabled `DynamicBodyHandle` keeps
 * ignoring its commands. Every case runs on the real `gwen-core` WASM, at 60 Hz.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError, type EntityId } from "@gwenjs/schema";

import { defineActor, definePrefab } from "../../src/actor/index.js";
import { defineLayout } from "../../src/actor/runtime/define-layout.js";
import { placeActor } from "../../src/actor/runtime/place.js";
import type { LayoutDefinition, LayoutHandle, PlaceHandle } from "../../src/actor/runtime/types.js";
import { useLayout } from "../../src/actor/runtime/use-layout.js";
import { defineComponent, Types } from "../../src/index.js";
import { entityIndex } from "../../src/engine/engine-api.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { useDynamicBody } from "../../../physics2d/src/composables/use-dynamic-body";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI, Physics2DConfig } from "../../../physics2d/src/types";

const NO_GRAVITY: Physics2DConfig = { gravity: { x: 0, y: 0 } };

/** The three dynamic-body commands under test. */
const COMMANDS = ["setLinearDamping", "applyImpulse", "setLinearVelocity"] as const;
type Command = (typeof COMMANDS)[number];

const Marker = defineComponent({
  name: "PhysicsNoBodyMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  readonly layouts: Array<{ dispose(): Promise<void> }>;
}

const opened: World[] = [];

/**
 * Layouts first, then the engine, for every world a case opened. An error does not stop the
 * loop: every world is released, and the first error is thrown after.
 */
afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  const errors: unknown[] = [];
  for (const world of worlds) {
    try {
      try {
        for (const layout of world.layouts) await layout.dispose();
      } finally {
        await world.handle.dispose();
      }
    } catch (err: unknown) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
});

/** A real physics2d engine with no gravity. Released in `afterEach`. */
async function openWorld(): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, ...NO_GRAVITY }));
    const world: World = { handle, physics: handle.engine.inject("physics2d"), layouts: [] };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** An entity with a dynamic body at the origin and a one-unit box. */
function dynamicBody(world: World): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "dynamic", 0, 0, { fixedRotation: true });
  world.physics.addBoxCollider(id, 0.5, 0.5);
  return id;
}

/** Runs `command` on `id`, with `value` as the damping or as the x component. */
function send(world: World, command: Command, id: EntityId, value: number): void {
  if (command === "setLinearDamping") world.physics.setLinearDamping(id, value);
  else if (command === "applyImpulse") world.physics.applyImpulse(id, value, 0);
  else world.physics.setLinearVelocity(id, value, 0);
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
function expectNoBody(world: World, command: Command, id: EntityId, value: number): void {
  const error = gwenError(capture(() => send(world, command, id, value)));
  expect(error.code).toBe("PHYSICS2D:BODY_NOT_FOUND");
  expect(error.message).toContain(`${command} rejected an entity with no rigid body.`);
}

function velocityX(world: World, id: EntityId): number {
  const velocity = world.physics.getLinearVelocity(id);
  if (velocity === null) throw new Error("expected a physics body");
  return velocity.x;
}

/** An actor whose factory is `setup`, installed on `world`. Each call builds a new definition. */
async function actor<API>(world: World, setup: () => API) {
  const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), setup);
  await world.handle.engine.use(def._plugin);
  return def;
}

/** Loads `layout` on the world's engine. The layout is disposed in `afterEach`. */
async function load<Refs extends Record<string, PlaceHandle<unknown>>>(
  world: World,
  layout: LayoutDefinition<Refs>,
): Promise<LayoutHandle<Refs>> {
  const handle = world.handle.engine.run(() => useLayout(layout, { lazy: true }));
  world.layouts.push(handle);
  await handle.load();
  return handle;
}

function placed<API>(ref: PlaceHandle<API> | undefined): PlaceHandle<API> {
  if (ref === undefined) throw new Error("expected a placed actor");
  return ref;
}

describe("physics2d commands on a live entity with no body (real wasm)", () => {
  it.each(COMMANDS)(
    "%s on a live entity with no body throws PHYSICS2D:BODY_NOT_FOUND naming the operation",
    async (command) => {
      const world = await openWorld();
      const id = world.handle.engine.createEntity();
      // Zero is a valid damping, impulse and velocity: only the missing body is refused.
      expectNoBody(world, command, id, 0);
    },
  );

  it("a body removed by removeBody makes the three commands throw PHYSICS2D:BODY_NOT_FOUND, and a body added again answers them", async () => {
    const world = await openWorld();
    const id = dynamicBody(world);
    world.physics.removeBody(id);
    for (const command of COMMANDS) expectNoBody(world, command, id, 1);
    world.physics.addRigidBody(id, "dynamic", 0, 0);
    for (const command of COMMANDS)
      expect(capture(() => send(world, command, id, 0))).toBe(undefined);
    world.physics.setLinearVelocity(id, 3, 0);
    expect(velocityX(world, id)).toBeCloseTo(3, 3);
  });

  it("a bad value on an entity with no body throws PHYSICS2D:BODY_NOT_FOUND, the entity is checked before the value", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    for (const command of COMMANDS) expectNoBody(world, command, id, Number.NaN);
  });

  it("a destroyed entity throws PHYSICS2D:STALE_ENTITY and not PHYSICS2D:BODY_NOT_FOUND", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    for (const command of COMMANDS) expectNoBody(world, command, id, 1);
    world.handle.engine.destroyEntity(id);
    for (const command of COMMANDS) {
      const error = gwenError(capture(() => send(world, command, id, 1)));
      expect(error.code).toBe("PHYSICS2D:STALE_ENTITY");
      expect(error.message).toContain(command);
    }
  });

  it("two engines keep their own bodies: the same entity slot throws in the engine that has no body and answers in the other", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const idA = dynamicBody(a);
    const idB = b.handle.engine.createEntity();
    expect(entityIndex(idA)).toBe(entityIndex(idB));
    for (const command of COMMANDS) {
      expect(capture(() => send(a, command, idA, 0))).toBe(undefined);
      expectNoBody(b, command, idB, 0);
    }
    a.physics.setLinearVelocity(idA, 3, 0);
    expect(velocityX(a, idA)).toBeCloseTo(3, 3);
  });

  it("a disabled DynamicBodyHandle ignores applyImpulse and setVelocity while the service throws for the same entity", async () => {
    const world = await openWorld();
    const Crate = await actor(world, () => ({ body: useDynamicBody() }));
    const crate = placed(
      (
        await load(
          world,
          defineLayout(() => ({ crate: placeActor(Crate, { at: [0, 0] }) })),
        )
      ).refs.crate,
    );
    crate.api.body.disable();
    expectNoBody(world, "applyImpulse", crate.entityId, 1);
    expect(capture(() => crate.api.body.applyImpulse(1, 0))).toBe(undefined);
    expect(capture(() => crate.api.body.setVelocity(1, 0))).toBe(undefined);
    crate.api.body.enable();
    crate.api.body.setVelocity(4, 0);
    expect(velocityX(world, crate.entityId)).toBeCloseTo(4, 3);
  });
});
