/**
 * The capsule collider and the removal of one collider, on the real `gwen-core` WASM.
 * `pixelsPerMeter` is 1 and gravity points to -Y unless a case says otherwise.
 * Every case first asserts the export it needs, so a build without it fails on that line.
 */
import { afterEach, describe, expect, it } from "vitest";

import { entityIndex, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type { Physics2DAPI, Physics2DConfig } from "../../src/types/index";

const STEP = 1 / 60;
const ALL = 0xffff_ffff;
const NOT_FINITE = "collider refused: a value is not finite";
const NEGATIVE = "collider refused: a value must not be negative";
const TOO_LARGE = "collider refused: a value is larger than the accepted magnitude";

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

function isPhysics2d(engine: object): engine is Physics2DWasmBridge {
  return "physics_add_box_collider" in engine;
}

async function openEngine() {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
  opened.push(handle);
  const wasm = handle.bridge.engine();
  if (!isPhysics2d(wasm)) throw new Error("expected the physics2d bridge");
  return { handle, wasm };
}

async function openWorld(config: Physics2DConfig = {}) {
  const { handle, wasm } = await openEngine();
  const { engine } = handle;
  await engine.use(Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: -9.81 }, ...config }));
  const physics: Physics2DAPI = engine.inject("physics2d");
  /** A body with no collider. `raw` is the body handle the collider exports take. */
  const body = (type: "fixed" | "dynamic", x: number, y: number, mass = 1) => {
    const id = engine.createEntity();
    const raw = physics.addRigidBody(id, type, x, y, { mass, fixedRotation: true });
    return { id, raw, slot: entityIndex(id) };
  };
  /** A floor whose top face is at y = 0. */
  const floor = () => {
    const { id } = body("fixed", 0, -0.5);
    physics.addBoxCollider(id, 20, 0.5, { colliderId: 3 });
  };
  const y = (id: EntityId): number => {
    const found = physics.getPosition(id);
    if (found === null) throw new Error("expected a body position");
    return found.y;
  };
  const advance = (frames: number) => handle.advance(frames, STEP);
  return { handle, wasm, physics, body, floor, y, advance };
}

/** A capsule of radius 0.5 and half height 1, with no id (`u32::MAX`). */
const CAPSULE = {
  ...{ radius: 0.5, halfHeight: 1, restitution: 0, friction: 0.5, density: 1 },
  ...{ id: ALL, offsetX: 0, offsetY: 0, oneWay: 0 },
};

function capsule(wasm: Physics2DWasmBridge, raw: number, over: Partial<typeof CAPSULE> = {}) {
  const c = { ...CAPSULE, ...over };
  // prettier-ignore
  wasm.physics_add_capsule_collider(
    raw, c.radius, c.halfHeight, c.restitution, c.friction, 0, c.density, ALL, ALL,
    c.id, c.offsetX, c.offsetY, c.oneWay,
  );
}

function thrown(run: () => void): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

function near(actual: number, expected: number, tolerance: number): void {
  expect(Math.abs(actual - expected), `${actual} is not ${expected}`).toBeLessThan(tolerance);
}

describe("physics2d capsule and collider removal through the real WASM", () => {
  it("a capsule rests on its round end", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_add_capsule_collider");
    const world = await openWorld();
    world.floor();
    /** A dynamic body that takes the rotation of its node: no `x`, no `y`. */
    const posed = (x: number, rotation: number) => {
      const id = world.handle.engine.createEntity();
      world.handle.bridge.engine().add_entity_transform(entityIndex(id), x, 3, rotation, 1, 1);
      const raw = world.physics.addRigidBody(id, "dynamic", undefined, undefined, {
        fixedRotation: true,
      });
      return { id, raw };
    };
    const tilted = posed(0, Math.PI / 4);
    capsule(world.wasm, tilted.raw);
    const upright = posed(-5, 0);
    capsule(world.wasm, upright.raw);
    const box = posed(5, Math.PI / 4);
    world.physics.addBoxCollider(box.id, 0.5, 1.5);
    await world.advance(180);
    near(world.y(tilted.id), 1.207, 0.02);
    near(world.y(upright.id), 1.5, 0.02);
    near(world.y(box.id), 1.414, 0.02);
  });

  it("capsule options: the offset, the collision id and the density", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_add_capsule_collider");
    const world = await openWorld();
    world.floor();
    const ids: (number | undefined)[] = [];
    world.handle.engine.hooks.hook("physics:collision", (contacts) => {
      for (const contact of contacts) ids.push(contact.aColliderId, contact.bColliderId);
    });
    const low = world.body("dynamic", 0, 4);
    capsule(world.wasm, low.raw, { offsetY: -0.5, id: 7 });
    await world.advance(180);
    near(world.y(low.id), 2, 0.02);
    expect(ids.sort()).toEqual([3, 7]);

    const pixels = await openWorld({ pixelsPerMeter: 50, gravity: { x: 0, y: 0 } });
    const heavy = pixels.body("dynamic", 0, 0, 0);
    capsule(pixels.wasm, heavy.raw, { radius: 25, halfHeight: 50 });
    await pixels.advance(1);
    // (pi * 25² + 100 * 50) / 50² = 2.785 kg.
    pixels.physics.applyImpulse(heavy.id, 2.785, 0);
    near(pixels.physics.getLinearVelocity(heavy.id)?.x ?? 0, 1, 0.01);
  });

  it("a one-way capsule lets a ball pass from below and holds it from above", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_add_capsule_collider");
    const world = await openWorld();
    capsule(world.wasm, world.body("fixed", 0, 0).raw, { oneWay: 1 });
    const ball = world.body("dynamic", 0, -4);
    world.physics.addBallCollider(ball.id, 0.5);
    world.physics.setLinearVelocity(ball.id, 0, 13);
    await world.advance(300);
    near(world.y(ball.id), 2, 0.02);
  });

  it("sibling stays: one of two boxes is removed, sleeping bodies on it wake and fall", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_remove_collider");
    const world = await openWorld();
    world.floor();
    const platform = world.body("fixed", 0, 5);
    world.physics.addBoxCollider(platform.id, 1, 0.5, { offsetX: -3, colliderId: 1 });
    world.physics.addBoxCollider(platform.id, 1, 0.5, { offsetX: 3, colliderId: 2 });
    const crate = world.body("dynamic", 10, 0.5);
    world.physics.addBoxCollider(crate.id, 1, 0.5, { offsetX: -2, colliderId: 1 });
    world.physics.addBoxCollider(crate.id, 1, 0.5, { offsetX: 2, colliderId: 2 });
    const onBall = (x: number) => {
      const ball = world.body("dynamic", x, 6);
      world.physics.addBallCollider(ball.id, 0.5);
      return ball.id;
    };
    const falls = onBall(-3);
    const stays = onBall(3);
    // Past the two seconds of rest after which rapier puts a body to sleep.
    await world.advance(300);
    near(world.y(falls), 6, 0.02);
    world.wasm.physics_remove_collider(platform.slot, 1);
    world.wasm.physics_remove_collider(crate.slot, 1);
    await world.advance(180);
    near(world.y(falls), 0.5, 0.02);
    near(world.y(stays), 6, 0.02);
    near(world.y(crate.id), 0.5, 0.02);
  });

  it("missing collider: one removal per call, then the code and the message", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_remove_collider");
    const world = await openWorld();
    const { id, slot } = world.body("fixed", 0, 0);
    world.physics.addBoxCollider(id, 1, 1, { colliderId: 5 });
    world.physics.addBoxCollider(id, 1, 1, { colliderId: 5 });
    world.physics.addBoxCollider(id, 1, 1, { offsetX: 10 });
    world.wasm.physics_remove_collider(slot, 5);
    await world.advance(1);
    expect(world.physics.pointQuery(0, 0)).toEqual([id]);
    world.wasm.physics_remove_collider(slot, 5);
    await world.advance(1);
    expect(world.physics.pointQuery(0, 0)).toEqual([]);
    for (const missing of [5, ALL]) {
      expect(thrown(() => world.wasm.physics_remove_collider(slot, missing))).toMatchObject({
        code: "PHYSICS2D:COLLIDER_NOT_FOUND",
        message: `no collider ${missing} is registered for slot ${slot}`,
      });
    }
    expect(world.physics.pointQuery(10, 0)).toEqual([id]);
    expect(thrown(() => world.wasm.physics_remove_collider(31, 5))).toMatchObject({
      code: "PHYSICS2D:BODY_NOT_FOUND",
    });
    const { wasm } = await openEngine();
    expect(thrown(() => wasm.physics_remove_collider(slot, 5))).toMatchObject({
      code: "PHYSICS2D:NOT_INITIALIZED",
    });
  });

  it("capsule refusals: each bound, the order of the checks, nothing added", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_add_capsule_collider");
    const world = await openWorld();
    const { raw, slot } = world.body("fixed", 0, 0);
    const sizes: [number, string][] = [
      [Number.NaN, NOT_FINITE],
      [Number.POSITIVE_INFINITY, NOT_FINITE],
      [-1, NEGATIVE],
      [1e7 + 1, TOO_LARGE],
    ];
    const refused: [Partial<typeof CAPSULE>, string][] = [
      ...sizes.map(([radius, why]): [Partial<typeof CAPSULE>, string] => [{ radius }, why]),
      ...sizes.map(([halfHeight, why]): [Partial<typeof CAPSULE>, string] => [{ halfHeight }, why]),
      [{ offsetX: Number.NaN }, NOT_FINITE],
      [{ offsetY: Number.POSITIVE_INFINITY }, NOT_FINITE],
      [{ friction: Number.NaN }, NOT_FINITE],
      [{ restitution: Number.NEGATIVE_INFINITY }, NOT_FINITE],
      [{ density: Number.NaN }, NOT_FINITE],
      [{ density: -1 }, NEGATIVE],
    ];
    for (const [over, message] of refused) {
      expect(thrown(() => capsule(world.wasm, raw, { ...over, id: 9 }))).toMatchObject({
        code: "PHYSICS2D:INVALID_COLLIDER",
        message,
      });
    }
    expect(thrown(() => world.wasm.physics_remove_collider(slot, 9))).toMatchObject({
      code: "PHYSICS2D:COLLIDER_NOT_FOUND",
    });
    const bounds = world.body("fixed", 0, 0).raw;
    for (const over of [{ radius: 0 }, { halfHeight: 0 }, { density: 0 }, { radius: 1e7 }]) {
      expect(thrown(() => capsule(world.wasm, bounds, over))).toBeUndefined();
    }
    expect(thrown(() => capsule(world.wasm, bounds, { halfHeight: 1e7 }))).toBeUndefined();
    await world.advance(1);
    expect(thrown(() => capsule(world.wasm, 999, { radius: -1 }))).toMatchObject({
      code: "PHYSICS2D:INVALID_COLLIDER",
    });
    expect(thrown(() => capsule(world.wasm, 999))).toMatchObject({
      code: "PHYSICS2D:STALE_BODY_HANDLE",
    });
    const { wasm } = await openEngine();
    expect(thrown(() => capsule(wasm, raw, { radius: -1 }))).toMatchObject({
      code: "PHYSICS2D:NOT_INITIALIZED",
    });
  });

  it("two engines: a removal in one leaves the collider of the other", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_remove_collider");
    const worlds = [await openWorld(), await openWorld()] as const;
    const bodies = worlds.map((world) => {
      const body = world.body("fixed", 0, 0);
      world.physics.addBoxCollider(body.id, 1, 1, { colliderId: 1 });
      return body;
    });
    worlds[0].wasm.physics_remove_collider(bodies[0]?.slot ?? -1, 1);
    for (const world of worlds) await world.advance(1);
    expect(worlds.map((world) => world.physics.pointQuery(0, 0).length)).toEqual([0, 1]);
  });
});
