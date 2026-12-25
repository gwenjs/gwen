/**
 * `teleport(x, y)` on the dynamic, static and kinematic body handles of physics2d moves the body
 * at once, through `physics.teleportBody`. Every case runs on the real `gwen-core` WASM through
 * `createRealEngine`, at 60 Hz, with real actors placed by a real layout.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError } from "@gwenjs/schema";

import { defineActor, definePrefab } from "#gwen/actor";
import { defineLayout } from "#gwen/actor";
import { placeActor } from "#gwen/actor";
import type { LayoutDefinition, LayoutHandle, PlaceHandle } from "#gwen/actor";
import { useLayout } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { GwenWasmError, Types, type EntityId } from "#gwen/core";
import { entityIndex } from "@gwenjs/schema";
import { onUpdate } from "#gwen/system";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import { Physics2DErrorCodes } from "../../src/errors";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DAPI, Physics2DConfig } from "../../src/types/index";

const STEP = 1 / 60;
const NO_GRAVITY: Physics2DConfig = { gravity: { x: 0, y: 0 } };

const Marker = defineComponent({
  name: "PhysicsBodyTeleportMarker",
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

/** A real physics2d engine. Released in `afterEach`. */
async function openWorld(config: Physics2DConfig = {}): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, ...config }));
    const world: World = { handle, physics: handle.engine.inject("physics2d"), layouts: [] };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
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

/** Whether a scene query at `(x, y)` hits a collider of `id`. */
function hit(world: World, id: EntityId, x: number, y: number): boolean {
  return world.physics.pointQuery(x, y).includes(id);
}

/** `teleport` of a handle, after an assertion that it exists: a missing method fails on it. */
function teleport(body: { teleport(x: number, y: number): void }, x: number, y: number): void {
  expect(typeof body.teleport, "teleport is missing").toBe("function");
  body.teleport(x, y);
}

function capture(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

describe("physics2d body handle teleport through the real WASM", () => {
  it("teleport on a dynamic handle moves the body and the transform at once, keeps its velocity, and the collider follows at the next step", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Crate = await actor(world, () => {
      useBoxCollider({ w: 50, h: 50 });
      return { body: useDynamicBody() };
    });
    const crate = placed(
      (
        await load(
          world,
          defineLayout(() => ({ crate: placeActor(Crate, { at: [300, 100] }) })),
        )
      ).refs.crate,
    );
    crate.api.body.setVelocity(30, 0);
    await world.handle.advance(1, STEP);
    teleport(crate.api.body, 10, 20);
    expect(position(world, crate.entityId)).toEqual({ x: 10, y: 20, rotation: 0 });
    expect(crate.api.body.velocity.x).toBeCloseTo(30, 3);
    expect(node(world, crate.entityId)).toEqual({ x: 10, y: 20 });
    // The collider is still at the old place until the step.
    expect(hit(world, crate.entityId, 10, 20)).toBe(false);
    expect(hit(world, crate.entityId, 300.5, 100)).toBe(true);
    await world.handle.advance(1, STEP);
    // The body carried its velocity from the new place: 30 units/s for one step.
    expect(node(world, crate.entityId).x).toBeCloseTo(10.5, 2);
    expect(node(world, crate.entityId).y).toBeCloseTo(20, 3);
    expect(hit(world, crate.entityId, 10.5, 20)).toBe(true);
    expect(hit(world, crate.entityId, 300.5, 100)).toBe(false);
  });

  it("teleport on a kinematic handle is instant, keeps its rotation and moveTo stays the next-step target until a teleport in the same frame drops it", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Mover = await actor(world, () => ({
      body: useKinematicBody({ initialRotation: Math.PI / 2 }),
    }));
    const mover = placed(
      (
        await load(
          world,
          defineLayout(() => ({ mover: placeActor(Mover, { at: [50, 20] }) })),
        )
      ).refs.mover,
    );
    // The aim of the first frame is taken at the step of the second.
    await world.handle.advance(2, STEP);
    expect(position(world, mover.entityId).rotation).toBeCloseTo(Math.PI / 2, 3);
    teleport(mover.api.body, 70, 80);
    expect(position(world, mover.entityId)).toEqual({
      x: 70,
      y: 80,
      rotation: expect.closeTo(Math.PI / 2, 3),
    });
    expect(node(world, mover.entityId)).toEqual({ x: 70, y: 80 });
    mover.api.body.moveTo(90, 80, Math.PI / 2);
    // moveTo is an aim: the body reaches it at the next step.
    expect(position(world, mover.entityId).x).toBeCloseTo(70, 3);
    await world.handle.advance(2, STEP);
    expect(position(world, mover.entityId).x).toBeCloseTo(90, 3);
    // A teleport after a moveTo in the same frame drops the aim.
    mover.api.body.moveTo(110, 80, Math.PI / 2);
    teleport(mover.api.body, 70, 80);
    await world.handle.advance(2, STEP);
    expect(position(world, mover.entityId).x).toBeCloseTo(70, 3);
  });

  it("a kinematic teleport from onUpdate drops the velocity step of that frame, then the body goes on", async () => {
    const world = await openWorld(NO_GRAVITY);
    let armed = false;
    const Mover = await actor(world, () => {
      const body = useKinematicBody();
      onUpdate(() => {
        if (!armed) return;
        armed = false;
        teleport(body, 500, 0);
      });
      return { body };
    });
    const mover = placed(
      (
        await load(
          world,
          defineLayout(() => ({ mover: placeActor(Mover, { at: [0, 0] }) })),
        )
      ).refs.mover,
    );
    mover.api.body.setVelocity(60, 0);
    await world.handle.advance(10, STEP);
    armed = true;
    await world.handle.advance(1, STEP);
    expect(position(world, mover.entityId).x).toBeCloseTo(500, 3);
    // The step set in onBeforeUpdate of the teleport frame is dropped: no motion this frame.
    await world.handle.advance(1, STEP);
    expect(position(world, mover.entityId).x).toBeCloseTo(500, 3);
    // 60 units/s: one unit per frame from 500.
    await world.handle.advance(1, STEP);
    expect(position(world, mover.entityId).x).toBeCloseTo(501, 3);
  });

  it("a kinematic body with a velocity goes on from the place it was teleported to", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Mover = await actor(world, () => ({ body: useKinematicBody() }));
    const mover = placed(
      (
        await load(
          world,
          defineLayout(() => ({ mover: placeActor(Mover, { at: [0, 0] }) })),
        )
      ).refs.mover,
    );
    mover.api.body.setVelocity(60, 0);
    await world.handle.advance(10, STEP);
    teleport(mover.api.body, 500, 0);
    await world.handle.advance(60, STEP);
    // 60 units/s for about one second, from 500. The aim of a frame is taken one step later.
    expect(position(world, mover.entityId).x).toBeCloseTo(560, -1);
    expect(position(world, mover.entityId).y).toBeCloseTo(0, 3);
  });

  it("teleport on a static handle moves the transform at once and the collider at the next step: a box dropped on the new place lands on it", async () => {
    const world = await openWorld();
    const Floor = await actor(world, () => {
      const body = useStaticBody();
      useSphereCollider({ radius: 25 });
      return { body };
    });
    const floor = placed(
      (
        await load(
          world,
          defineLayout(() => ({ floor: placeActor(Floor, { at: [0, 0] }) })),
        )
      ).refs.floor,
    );
    // One step puts the collider in the scene queries at the old place.
    await world.handle.advance(1, STEP);
    expect(hit(world, floor.entityId, 0, 0)).toBe(true);
    teleport(floor.api.body, 400, -300);
    expect(position(world, floor.entityId)).toEqual({ x: 400, y: -300, rotation: 0 });
    expect(node(world, floor.entityId)).toEqual({ x: 400, y: -300 });
    // The collider is still at the old place until the step.
    expect(hit(world, floor.entityId, 0, 0)).toBe(true);
    expect(hit(world, floor.entityId, 400, -300)).toBe(false);
    const probe = world.handle.engine.createEntity();
    world.physics.addRigidBody(probe, "dynamic", 400, -500, { fixedRotation: true });
    world.physics.addBoxCollider(probe, 25, 25);
    await world.handle.advance(1, STEP);
    expect(hit(world, floor.entityId, 400, -300)).toBe(true);
    expect(hit(world, floor.entityId, 0, 0)).toBe(false);
    await world.handle.advance(179, STEP);
    // The floor is a one-metre ball centred at -300: the face toward screen-up is at -325, the probe centre 25 above.
    expect(position(world, probe).y).toBeCloseTo(-350, 0);
    expect(position(world, probe).x).toBeCloseTo(400, 0);
  });

  it.each(["dynamic", "static", "kinematic"] as const)(
    "teleport on a disabled %s handle does nothing and enable takes the pose of the transform",
    async (kind) => {
      const world = await openWorld(NO_GRAVITY);
      const Body = await actor(world, () => ({
        body:
          kind === "dynamic"
            ? useDynamicBody()
            : kind === "static"
              ? useStaticBody()
              : useKinematicBody(),
      }));
      const body = placed(
        (
          await load(
            world,
            defineLayout(() => ({ body: placeActor(Body, { at: [300, 100] }) })),
          )
        ).refs.body,
      );
      await world.handle.advance(1, STEP);
      body.api.body.disable();
      // A teleport of the removed body would throw PHYSICS2D:BODY_NOT_FOUND.
      expect(capture(() => teleport(body.api.body, 10, 20))).toBeUndefined();
      expect(node(world, body.entityId)).toEqual({ x: 300, y: 100 });
      body.api.body.enable();
      expect(position(world, body.entityId).x).toBeCloseTo(300, 3);
      expect(position(world, body.entityId).y).toBeCloseTo(100, 3);
    },
  );

  it("teleport on a handle with a refused position throws PHYSICS2D:INVALID_POSITION and leaves the body", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Crate = await actor(world, () => ({ body: useDynamicBody() }));
    const crate = placed(
      (
        await load(
          world,
          defineLayout(() => ({ crate: placeActor(Crate, { at: [300, 100] }) })),
        )
      ).refs.crate,
    );
    const error = capture(() => teleport(crate.api.body, Number.NaN, 0));
    expect(error).toBeInstanceOf(GwenWasmError);
    expect(error instanceof GwenWasmError ? error.code : undefined).toBe(
      Physics2DErrorCodes.INVALID_POSITION,
    );
    expect(position(world, crate.entityId).x).toBeCloseTo(300, 3);
    expect(position(world, crate.entityId).y).toBeCloseTo(100, 3);
    // The limits are accepted.
    expect(capture(() => teleport(crate.api.body, 1e7, -1e7))).toBeUndefined();
    expect(position(world, crate.entityId).x).toBe(1e7);
  });

  it("teleport on the handle of a despawned actor throws PHYSICS2D:STALE_ENTITY", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Crate = await actor(world, () => ({ body: useDynamicBody() }));
    const crate = placed(
      (
        await load(
          world,
          defineLayout(() => ({ crate: placeActor(Crate, { at: [300, 100] }) })),
        )
      ).refs.crate,
    );
    const body = crate.api.body;
    crate.despawn();
    const error = capture(() => teleport(body, 1, 1));
    expect(error).toBeInstanceOf(GwenError);
    expect(error instanceof GwenError ? error.code : undefined).toBe("PHYSICS2D:STALE_ENTITY");
  });

  it("two engines with the same actor teleport their own bodies", async () => {
    const left = await openWorld(NO_GRAVITY);
    const right = await openWorld(NO_GRAVITY);
    const setup = () => ({ body: useDynamicBody() });
    const LeftCrate = await actor(left, setup);
    const RightCrate = await actor(right, setup);
    const layout = (Crate: typeof LeftCrate) =>
      defineLayout(() => ({ crate: placeActor(Crate, { at: [300, 100] }) }));
    const a = placed((await load(left, layout(LeftCrate))).refs.crate);
    const b = placed((await load(right, layout(RightCrate))).refs.crate);
    expect(entityIndex(a.entityId)).toBe(entityIndex(b.entityId));
    teleport(a.api.body, 400, 100);
    teleport(b.api.body, 200, 100);
    expect(position(left, a.entityId).x).toBeCloseTo(400, 3);
    expect(position(right, b.entityId).x).toBeCloseTo(200, 3);
    await left.handle.advance(1, STEP);
    await right.handle.advance(1, STEP);
    expect(node(left, a.entityId).x).toBeCloseTo(400, 3);
    expect(node(right, b.entityId).x).toBeCloseTo(200, 3);
  });
});
