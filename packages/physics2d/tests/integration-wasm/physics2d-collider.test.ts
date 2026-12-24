/**
 * The capsule collider and the removal of one collider, on the real `gwen-core` WASM.
 * Each case first asserts the export it needs, so a build without it fails on that line.
 */
import { afterEach, describe, expect, it } from "vitest";

import { entityIndex, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type { Physics2DAPI, Physics2DConfig } from "../../src/types/index";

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
  try {
    const wasm = handle.bridge.engine();
    if (!isPhysics2d(wasm)) throw new Error("expected the physics2d bridge");
    opened.push(handle);
    return { handle, wasm };
  } finally {
    if (!opened.includes(handle)) await handle.dispose();
  }
}

/** `pixelsPerMeter` 1 and gravity toward -Y, unless `config` says otherwise. */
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
  const floor = () => physics.addBoxCollider(body("fixed", 0, -0.5).id, 20, 0.5, { colliderId: 3 });
  const y = (id: EntityId) => physics.getPosition(id)?.y ?? Number.NaN;
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  return { handle, wasm, physics, body, floor, y, advance };
}

/** A capsule of radius 0.5 and half height 1, with no id (`u32::MAX`). */
// prettier-ignore
const CAPSULE = {
  radius: 0.5, halfHeight: 1, restitution: 0, friction: 0.5, density: 1,
  id: ALL, offsetX: 0, offsetY: 0, oneWay: 0,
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

const failure = (name: string) => ({ code: `PHYSICS2D:${name}` });

function near(actual: number, expected: number, tolerance = 0.02): void {
  expect(Math.abs(actual - expected), `${actual} is not ${expected}`).toBeLessThan(tolerance);
}

describe("physics2d capsule and collider removal through the real WASM", () => {
  it("a capsule rests on its round end", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_add_capsule_collider");
    const world = await openWorld();
    world.floor();
    /** A dynamic body that takes the rotation of its node: no `x`, no `y`. */
    const posed = (x: number, angle: number) => {
      const id = world.handle.engine.createEntity();
      world.handle.bridge.engine().add_entity_transform(entityIndex(id), x, 3, angle, 1, 1);
      const locked = { fixedRotation: true };
      return { id, raw: world.physics.addRigidBody(id, "dynamic", undefined, undefined, locked) };
    };
    const tilted = posed(0, Math.PI / 4);
    capsule(world.wasm, tilted.raw);
    const upright = posed(-5, 0);
    capsule(world.wasm, upright.raw);
    const box = posed(5, Math.PI / 4);
    world.physics.addBoxCollider(box.id, 0.5, 1.5);
    await world.advance(180);
    near(world.y(tilted.id), 1.207);
    near(world.y(upright.id), 1.5);
    near(world.y(box.id), 1.414);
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
    near(world.y(low.id), 2);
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
    near(world.y(ball.id), 2);
  });

  it("sibling stays: one of two boxes is removed, sleeping bodies on it wake and fall", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_remove_collider");
    const world = await openWorld();
    world.floor();
    const platform = world.body("fixed", 0, 5);
    const crate = world.body("dynamic", 10, 0.5);
    for (const colliderId of [1, 2]) {
      const side = colliderId === 1 ? -1 : 1;
      world.physics.addBoxCollider(platform.id, 1, 0.5, { offsetX: 3 * side, colliderId });
      world.physics.addBoxCollider(crate.id, 1, 0.5, { offsetX: 2 * side, colliderId });
    }
    const onBall = (x: number) => {
      const ball = world.body("dynamic", x, 6);
      world.physics.addBallCollider(ball.id, 0.5);
      return ball.id;
    };
    const falls = onBall(-3);
    const stays = onBall(3);
    // Past the two seconds of rest after which rapier puts a body to sleep.
    await world.advance(300);
    near(world.y(falls), 6);
    world.wasm.physics_remove_collider(platform.slot, 1);
    world.wasm.physics_remove_collider(crate.slot, 1);
    await world.advance(180);
    near(world.y(falls), 0.5);
    near(world.y(stays), 6);
    near(world.y(crate.id), 0.5);
  });

  it("missing collider: one removal per call, then the code and the message", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_remove_collider");
    const world = await openWorld();
    const { id, slot } = world.body("fixed", 0, 0);
    world.physics.addBoxCollider(id, 1, 1, { colliderId: 5 });
    world.physics.addBoxCollider(id, 1, 1, { colliderId: 5 });
    world.physics.addBoxCollider(id, 1, 1, { offsetX: 10 });
    for (const left of [[id], []]) {
      world.wasm.physics_remove_collider(slot, 5);
      await world.advance(1);
      expect(world.physics.pointQuery(0, 0)).toEqual(left);
    }
    for (const missing of [5, ALL]) {
      expect(thrown(() => world.wasm.physics_remove_collider(slot, missing))).toMatchObject({
        ...failure("COLLIDER_NOT_FOUND"),
        message: `no collider ${missing} is registered for slot ${slot}`,
      });
    }
    expect(world.physics.pointQuery(10, 0)).toEqual([id]);
    const noBody = thrown(() => world.wasm.physics_remove_collider(31, 5));
    expect(noBody).toMatchObject(failure("BODY_NOT_FOUND"));
    const { wasm } = await openEngine();
    const noWorld = thrown(() => wasm.physics_remove_collider(slot, 5));
    expect(noWorld).toMatchObject(failure("NOT_INITIALIZED"));
  });

  it("capsule refusals: each bound, the order of the checks, nothing added", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_add_capsule_collider");
    const world = await openWorld();
    const { raw, slot } = world.body("fixed", 0, 0);
    const refused: [Partial<typeof CAPSULE>, string][] = [[{ density: -1 }, NEGATIVE]];
    const sizes = ["radius", "halfHeight"] as const;
    for (const key of [...sizes, "offsetX", "offsetY", "friction", "restitution", "density"]) {
      refused.push([{ [key]: Number.NaN }, NOT_FINITE]);
      refused.push([{ [key]: Number.NEGATIVE_INFINITY }, NOT_FINITE]);
    }
    for (const key of sizes) {
      refused.push([{ [key]: -1 }, NEGATIVE], [{ [key]: 1e7 + 1 }, TOO_LARGE]);
    }
    for (const [over, message] of refused) {
      const error = thrown(() => capsule(world.wasm, raw, { ...over, id: 9 }));
      expect(error).toMatchObject({ ...failure("INVALID_COLLIDER"), message });
    }
    const added = thrown(() => world.wasm.physics_remove_collider(slot, 9));
    expect(added).toMatchObject(failure("COLLIDER_NOT_FOUND"));
    const bounds = world.body("fixed", 0, 0).raw;
    for (const key of sizes) {
      for (const size of [0, 1e7]) {
        expect(thrown(() => capsule(world.wasm, bounds, { [key]: size }))).toBeUndefined();
      }
    }
    expect(thrown(() => capsule(world.wasm, bounds, { density: 0 }))).toBeUndefined();
    await world.advance(1);
    const badValue = thrown(() => capsule(world.wasm, 999, { radius: -1 }));
    expect(badValue).toMatchObject(failure("INVALID_COLLIDER"));
    const badHandle = thrown(() => capsule(world.wasm, 999));
    expect(badHandle).toMatchObject(failure("STALE_BODY_HANDLE"));
    const { wasm } = await openEngine();
    const noWorld = thrown(() => capsule(wasm, raw, { radius: -1 }));
    expect(noWorld).toMatchObject(failure("NOT_INITIALIZED"));
  });

  it("two engines: a removal in one leaves the collider of the other", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain("physics_remove_collider");
    const worlds = [await openWorld(), await openWorld()] as const;
    const slots = worlds.map((world) => {
      const { id, slot } = world.body("fixed", 0, 0);
      world.physics.addBoxCollider(id, 1, 1, { colliderId: 1 });
      return slot;
    });
    expect(slots[0]).toBe(slots[1]);
    worlds[0].wasm.physics_remove_collider(slots[0] ?? -1, 1);
    for (const world of worlds) await world.advance(1);
    expect(worlds.map((world) => world.physics.pointQuery(0, 0).length)).toEqual([0, 1]);
  });
});
