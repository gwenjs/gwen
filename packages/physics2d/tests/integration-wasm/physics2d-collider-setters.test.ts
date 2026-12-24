/**
 * The collider groups setter on the real WASM. Each case first asserts the export it needs.
 */
import { afterEach, describe, expect, it } from "vitest";

import { entityIndex, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type { ColliderOptions, Physics2DAPI } from "../../src/types/index";

const ALL = 0xffff_ffff;
const GROUPS = "physics_set_collider_groups";
/** Frames of rest before the change: the box is awake after 10, asleep after 300. */
const RESTS = [10, 300] as const;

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

async function openWorld(gravityY = -9.81) {
  const { handle, wasm } = await openEngine();
  const { engine } = handle;
  await engine.use(Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: gravityY } }));
  const physics: Physics2DAPI = engine.inject("physics2d");
  /** Every contact that started or stopped, with its two collider ids. */
  const contacts: string[] = [];
  engine.hooks.hook("physics:collision", (batch) => {
    for (const { aColliderId, bColliderId, started } of batch) {
      contacts.push(`${[aColliderId, bColliderId].sort().join("-")} ${started}`);
    }
  });
  const body = (type: "fixed" | "dynamic", x: number, y: number, mass = 1) => {
    const entity = engine.createEntity();
    physics.addRigidBody(entity, type, x, y, { mass, fixedRotation: true });
    return { entity, slot: entityIndex(entity) };
  };
  /** A body with one box collider of half extents `hw`, `hh`. */
  const box = (at: ReturnType<typeof body>, hw: number, hh: number, opts: ColliderOptions) => {
    physics.addBoxCollider(at.entity, hw, hh, opts);
    return { ...at, id: opts.colliderId ?? ALL };
  };
  const ball = (x: number, y: number, radius: number, opts: ColliderOptions) => {
    const at = body("dynamic", x, y);
    physics.addBallCollider(at.entity, radius, opts);
    return at;
  };
  const at = (entity: EntityId) => physics.getPosition(entity) ?? { x: Number.NaN, y: Number.NaN };
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  return { wasm, physics, contacts, body, box, ball, at, advance };
}

/** The ground (id 10, top face at y = 0) and a box (id 20) at rest on it. */
async function openScene(
  rest: number,
  groups: { ground?: ColliderOptions; box?: ColliderOptions } = {},
  gravityY?: number,
) {
  const world = await openWorld(gravityY);
  const floor = world.body("fixed", 0, -0.5);
  const ground = world.box(floor, 20, 0.5, { colliderId: 10, ...groups.ground });
  const crate = world.body("dynamic", 0, 0.5);
  const box = world.box(crate, 0.5, 0.5, { colliderId: 20, ...groups.box });
  await world.advance(rest);
  world.contacts.length = 0;
  return { ...world, ground, crate: box };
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

/**
 * A platform of two one-way boxes, the target (id 1, x = -6) and its sibling (id 2, x = 6),
 * after `change`. Each side reports what its collider does.
 */
async function probe(change: (wasm: Physics2DWasmBridge, slot: number) => void) {
  const world = await openWorld();
  const platform = world.body("fixed", 0, 0);
  const made = { friction: 0.6, restitution: 0.8, layer: 2, mask: 4, oneWay: true };
  world.box(platform, 2, 0.5, { ...made, colliderId: 1, offsetX: -6 });
  world.box(platform, 2, 0.5, { ...made, colliderId: 2, offsetX: 6 });
  await world.advance(1);
  change(world.wasm, platform.slot);
  await world.advance(1);
  const other = { friction: 0, restitution: 0, layer: 4, mask: 2 };
  const sides = [-6, 6].map((x) => {
    const slider = world.box(world.body("dynamic", x - 1.5, 0.76), 0.25, 0.25, other);
    const dropped = world.ball(x, 2, 0.25, { ...other, restitution: 1, colliderId: 7 });
    const rising = world.ball(x + 1.5, -3, 0.25, other);
    const stranger = world.ball(x + 0.75, 2, 0.25, { layer: 8 });
    return { x, slider, dropped, rising, stranger, low: Number.POSITIVE_INFINITY, peak: 0 };
  });
  await world.advance(5);
  for (const side of sides) {
    world.physics.setLinearVelocity(side.slider.entity, 1.5, 0);
    world.physics.setLinearVelocity(side.rising.entity, 0, 11);
  }
  for (let frame = 0; frame < 150; frame += 1) {
    await world.advance(1);
    for (const side of sides) {
      const { y } = world.at(side.dropped.entity);
      side.peak = y < side.low ? y : Math.max(side.peak, y);
      side.low = Math.min(side.low, y);
    }
  }
  const round = (value: number) => Math.round(value * 10) / 10;
  const [target, sibling] = sides.map((side, index) => ({
    slid: round(world.at(side.slider.entity).x - side.x),
    peak: round(side.peak),
    rose: round(Math.max(-9, world.at(side.rising.entity).y)),
    stranger: world.at(side.stranger.entity).y < -2,
    touched: world.contacts.includes(`${index + 1}-7 true`),
  }));
  return { target, sibling };
}

describe("physics2d collider groups setter through the real WASM", () => {
  it("groups", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(GROUPS);
    // [collider changed, its membership, its filter, the box holds]. The first case of each
    // collider holds: the groups put back after a pass.
    const cases = [
      ["box", 2, 1, true],
      ["box", 1, 2, false],
      ["box", 4, 1, false],
      ["box", 2, 4, false],
      ["ground", 1, 2, true],
      ["ground", 2, 1, false],
      ["ground", 4, 2, false],
      ["ground", 1, 4, false],
    ] as const;
    for (const rest of RESTS) {
      for (const [on, membership, filter, holds] of cases) {
        const made =
          on === "box" ? { ground: { layer: 1, mask: 2 } } : { box: { layer: 2, mask: 1 } };
        const scene = await openScene(rest, made);
        const { slot, id } = on === "box" ? scene.crate : scene.ground;
        const { entity } = scene.crate;
        scene.wasm.physics_set_collider_groups(slot, id, membership, filter);
        await scene.advance(60);
        const { y } = scene.at(entity);
        const label = `${on} (${membership}, ${filter}) after ${rest}: y = ${y}`;
        expect(Math.abs(y - 0.5) < 0.02, label).toBe(holds);
        expect(y < -1, label).toBe(!holds);
        if (holds) continue;
        const [back, backFilter] = on === "box" ? [2, 1] : [1, 2];
        scene.wasm.physics_set_collider_groups(slot, id, back, backFilter);
        scene.physics.teleportBody(entity, 0, 3);
        scene.physics.setLinearVelocity(entity, 0, 0);
        await scene.advance(120);
        near(scene.at(entity).y, 0.5);
      }
    }
  });

  it("sibling stays", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(GROUPS);
    const made = { slid: -1.1, peak: 1.5, rose: 0.8, stranger: true, touched: true };
    expect(await probe(() => undefined)).toEqual({ target: made, sibling: made });
    const applied = await probe((wasm, slot) => wasm.physics_set_collider_groups(slot, 1, 2, 0));
    expect(applied.sibling).toEqual(made);
    expect(applied.target).not.toEqual(made);
    const putBack = await probe((wasm, slot) => {
      wasm.physics_set_collider_groups(slot, 1, 2, 0);
      wasm.physics_set_collider_groups(slot, 1, 2, 4);
    });
    expect(putBack).toEqual({ target: made, sibling: made });
    // The density stays: two colliders of 1 kg, so an impulse of 2 gives a speed of 1.
    const world = await openWorld(0);
    const pair = world.body("dynamic", 0, 0, 0);
    world.box(pair, 0.5, 0.5, { colliderId: 1, offsetX: -2 });
    world.box(pair, 0.5, 0.5, { colliderId: 2, offsetX: 2 });
    await world.advance(1);
    world.wasm.physics_set_collider_groups(pair.slot, 1, ALL, 0);
    await world.advance(1);
    world.physics.applyImpulse(pair.entity, 2, 0);
    near(world.physics.getLinearVelocity(pair.entity)?.x ?? Number.NaN, 1, 0.01);
  });

  it("missing target", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(GROUPS);
    const world = await openWorld();
    const { slot } = world.box(world.body("fixed", 0, 0), 1, 1, {});
    const { wasm: bare } = await openEngine();
    for (const missing of [99, ALL]) {
      const run = () => world.wasm.physics_set_collider_groups(slot, missing, ALL, 0);
      expect(thrown(run)).toMatchObject({
        ...failure("COLLIDER_NOT_FOUND"),
        message: `no collider ${missing} is registered for slot ${slot}`,
      });
    }
    const noBody = () => world.wasm.physics_set_collider_groups(31, 99, ALL, 0);
    expect(thrown(noBody)).toMatchObject(failure("BODY_NOT_FOUND"));
    const noWorld = () => bare.physics_set_collider_groups(slot, 99, ALL, 0);
    expect(thrown(noWorld)).toMatchObject(failure("NOT_INITIALIZED"));
  });

  it("two engines", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(GROUPS);
    const changed = await openScene(10);
    const kept = await openScene(10);
    expect(changed.crate.slot).toBe(kept.crate.slot);
    changed.wasm.physics_set_collider_groups(changed.crate.slot, 20, ALL, 0);
    await changed.advance(60);
    await kept.advance(60);
    expect(changed.at(changed.crate.entity).y).toBeLessThan(-1);
    near(kept.at(kept.crate.entity).y, 0.5);
  });

  it("same value", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(GROUPS);
    // [rest, gravity, membership, filter]: the values the box was made with, then changed values
    // that hold it, then, without gravity, changed values that drop its contact.
    const cases = [
      [10, -9.81, ALL, ALL],
      [300, -9.81, ALL, ALL],
      [10, -9.81, 2, 1],
      [10, 0, ALL, 0],
    ] as const;
    for (const [rest, gravityY, membership, filter] of cases) {
      const scene = await openScene(rest, {}, gravityY);
      const { slot, id, entity } = scene.crate;
      scene.wasm.physics_set_collider_groups(slot, id, membership, filter);
      await scene.advance(10);
      scene.contacts.length = 0;
      const before = scene.at(entity);
      scene.wasm.physics_set_collider_groups(slot, id, membership, filter);
      await scene.advance(60);
      near(scene.at(entity).x, before.x, 1e-3);
      near(scene.at(entity).y, before.y, 1e-3);
      expect(scene.contacts).toEqual([]);
    }
  });
});
