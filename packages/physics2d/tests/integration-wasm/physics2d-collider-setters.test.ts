/**
 * The collider setters on the real WASM. Each case first asserts the export it needs.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineComponent } from "#gwen/core";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { defineCollisions } from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type { ColliderOptions, Physics2DAPI } from "../../src/types/index";

const ALL = 0xffff_ffff;
const GROUPS = "physics_set_collider_groups";
const MATERIAL = "physics_set_collider_material";
const ENABLED = "physics_set_collider_enabled";
const SENSOR = "physics_set_collider_sensor";
/** A row for the entity: dormancy lives on it. */
const Marker = defineComponent({
  name: "ColliderSetterMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
/** Frames of rest before the change: the box is awake after 10, asleep after 300. */
const RESTS = [10, 300] as const;
/** `ground` holds `box`. The platform holds the visitors, which pass each other. */
const Groups = defineCollisions({
  ground: ["box"],
  box: [],
  platform: ["visitor"],
  visitor: [],
  stranger: [],
});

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

async function openWorld(gravityY = -9.81, gravityX = 0) {
  const { handle, wasm } = await openEngine();
  const { engine } = handle;
  await engine.use(Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: gravityX, y: gravityY } }));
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
  const speed = (entity: EntityId) => physics.getLinearVelocity(entity)?.x ?? Number.NaN;
  /** Drops the body from 3 m and lets it come to rest. */
  const redrop = async (entity: EntityId) => {
    physics.teleportBody(entity, 0, 3);
    physics.setLinearVelocity(entity, 0, 0);
    await advance(120);
  };
  return { engine, wasm, physics, contacts, body, box, ball, at, advance, speed, redrop };
}

/** The ground (id 10, top face at y = 0) and a box (id 20) at rest on it. */
async function openScene(
  rest: number,
  groups: { ground?: ColliderOptions; box?: ColliderOptions } = {},
  gravityY?: number,
  gravityX?: number,
) {
  const world = await openWorld(gravityY, gravityX);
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
  const made = { friction: 0.6, restitution: 0.8, group: Groups.platform, oneWay: true };
  world.box(platform, 2, 0.5, { ...made, colliderId: 1, offsetX: -6 });
  world.box(platform, 2, 0.5, { ...made, colliderId: 2, offsetX: 6 });
  await world.advance(1);
  change(world.wasm, platform.slot);
  await world.advance(1);
  const other = { friction: 0, restitution: 0, group: Groups.visitor };
  const sides = [-6, 6].map((x) => {
    const slider = world.box(world.body("dynamic", x - 1.5, 0.76), 0.25, 0.25, other);
    const dropped = world.ball(x, 2, 0.25, { ...other, restitution: 1, colliderId: 7 });
    const rising = world.ball(x + 1.5, -3, 0.25, other);
    const stranger = world.ball(x + 0.75, 2, 0.25, { group: Groups.stranger });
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
    // [collider changed, its membership, its filter, the box holds]. The other collider keeps its
    // own: `ground` is (1, 2) and `box` is (2, 1). One side listing the other is enough, so the
    // pass needs both to fail. The first case of each collider holds: the groups put back.
    const cases = [
      ["box", 2, 1, true],
      ["box", 1, 2, false],
      ["box", 4, 4, false],
      ["box", 4, 1, true],
      ["box", 2, 4, true],
      ["ground", 1, 2, true],
      ["ground", 2, 1, false],
      ["ground", 4, 4, false],
      ["ground", 4, 2, true],
      ["ground", 1, 4, true],
    ] as const;
    for (const rest of RESTS) {
      for (const [on, membership, filter, holds] of cases) {
        const scene = await openScene(rest);
        const [target, other] =
          on === "box" ? [scene.crate, scene.ground] : [scene.ground, scene.crate];
        const [back, backFilter] = on === "box" ? [2, 1] : [1, 2];
        const { slot, id } = target;
        const { entity } = scene.crate;
        scene.wasm.physics_set_collider_groups(other.slot, other.id, backFilter, back);
        scene.wasm.physics_set_collider_groups(slot, id, membership, filter);
        await scene.advance(60);
        const { y } = scene.at(entity);
        const label = `${on} (${membership}, ${filter}) after ${rest}: y = ${y}`;
        expect(Math.abs(y - 0.5) < 0.02, label).toBe(holds);
        expect(y < -1, label).toBe(!holds);
        if (holds) continue;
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
    // The bits of `platform` and `visitor`, the first two groups of the world.
    const [membership, filter] = [1, 2];
    const applied = await probe((wasm, slot) =>
      wasm.physics_set_collider_groups(slot, 1, membership, 0),
    );
    expect(applied.sibling).toEqual(made);
    expect(applied.target).not.toEqual(made);
    const putBack = await probe((wasm, slot) => {
      wasm.physics_set_collider_groups(slot, 1, membership, 0);
      wasm.physics_set_collider_groups(slot, 1, membership, filter);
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
    changed.wasm.physics_set_collider_groups(changed.crate.slot, 20, 0, 0);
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
      [10, 0, 0, 0],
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

/** Friction 1 on both sides: the box holds under a sideways gravity of 7 m/s². */
const GRIP = { ground: { friction: 1 }, box: { friction: 1 } };
/** Awake or asleep, with the change made on the box or on the ground. */
const CASES = RESTS.flatMap((rest) => (["box", "ground"] as const).map((on) => ({ rest, on })));

/** The three setters, each with a value the collider was not made with. */
const SETTERS = [
  (wasm: Physics2DWasmBridge, slot: number, id: number) =>
    wasm.physics_set_collider_material(slot, id, 0, 0),
  (wasm: Physics2DWasmBridge, slot: number, id: number) =>
    wasm.physics_set_collider_enabled(slot, id, false),
  (wasm: Physics2DWasmBridge, slot: number, id: number) =>
    wasm.physics_set_collider_sensor(slot, id, true),
];

describe("physics2d collider material, enabled and sensor setters through the real WASM", () => {
  it("material friction", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(MATERIAL);
    for (const { rest, on } of CASES) {
      const scene = await openScene(rest, GRIP, -9.81, 7);
      const { slot, id } = on === "box" ? scene.crate : scene.ground;
      const { entity } = scene.crate;
      near(scene.speed(entity), 0);
      scene.wasm.physics_set_collider_material(slot, id, 0, 0);
      await scene.advance(60);
      // Friction 0.5 on the pair: 7 - 0.5 * 9.81 = 2.1 m/s² for one second.
      near(scene.speed(entity), 2.1, 0.15);
      scene.wasm.physics_set_collider_material(slot, id, 1, 0);
      await scene.advance(90);
      near(scene.speed(entity), 0);
      expect(scene.contacts, `${on} after ${rest}`).toEqual([]);
    }
  });

  it("material restitution", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(MATERIAL);
    for (const { rest, on } of CASES) {
      const world = await openWorld();
      const floor = world.body("fixed", 0, -0.5);
      const ground = world.box(floor, 20, 0.5, { colliderId: 10 });
      const ball = world.ball(0, 0.5, 0.5, { colliderId: 20 });
      await world.advance(rest);
      world.contacts.length = 0;
      const { slot, id } = on === "box" ? { slot: ball.slot, id: 20 } : ground;
      /** The highest point of the ball after it lands from 3 m. */
      const peakAfterDrop = async () => {
        world.physics.teleportBody(ball.entity, 0, 3);
        world.physics.setLinearVelocity(ball.entity, 0, 0);
        let peak = 0;
        let landed = false;
        for (let frame = 0; frame < 90; frame += 1) {
          await world.advance(1);
          const { y } = world.at(ball.entity);
          landed ||= y < 0.6;
          if (landed) peak = Math.max(peak, y);
        }
        return peak;
      };
      world.wasm.physics_set_collider_material(slot, id, 0.5, 1);
      await world.advance(10);
      expect(world.contacts, `${on} after ${rest}`).toEqual([]);
      expect(await peakAfterDrop()).toBeGreaterThan(0.9);
      world.wasm.physics_set_collider_material(slot, id, 0.5, 0);
      expect(await peakAfterDrop()).toBeLessThan(0.6);
    }
  });

  it("enabled", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(ENABLED);
    for (const { rest, on } of CASES) {
      const scene = await openScene(rest);
      const { slot, id } = on === "box" ? scene.crate : scene.ground;
      const { entity } = scene.crate;
      scene.wasm.physics_set_collider_enabled(slot, id, false);
      await scene.advance(60);
      expect(scene.at(entity).y, `${on} after ${rest}`).toBeLessThan(-1);
      scene.wasm.physics_set_collider_enabled(slot, id, true);
      await scene.redrop(entity);
      near(scene.at(entity).y, 0.5);
    }
  });

  it("sensor", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SENSOR);
    for (const { rest, on } of CASES) {
      const scene = await openScene(rest);
      const { slot, id } = on === "box" ? scene.crate : scene.ground;
      const { entity } = scene.crate;
      const pair = (key: string) => scene.contacts.filter((contact) => contact.startsWith(key));
      scene.wasm.physics_set_collider_sensor(slot, id, true);
      await scene.advance(60);
      expect(scene.at(entity).y, `${on} after ${rest}`).toBeLessThan(-1);
      expect(pair("10-20").at(-1)).toBe("10-20 false");
      if (on === "ground") {
        const passer = scene.box(scene.body("dynamic", 5, 2), 0.5, 0.5, { colliderId: 30 });
        await scene.advance(90);
        expect(scene.at(passer.entity).y).toBeLessThan(-1);
        expect(pair("10-30")).toEqual(["10-30 true", "10-30 false"]);
      }
      scene.wasm.physics_set_collider_sensor(slot, id, false);
      await scene.redrop(entity);
      near(scene.at(entity).y, 0.5);
    }
  });

  it("setters keep the sibling", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(MATERIAL);
    const made = { slid: -1.1, peak: 1.5, rose: 0.8, stranger: true, touched: true };
    const slippery = await probe((wasm, slot) => wasm.physics_set_collider_material(slot, 1, 0, 0));
    expect(slippery).toEqual({
      target: { ...made, slid: 2.2, peak: 0.8, rose: 0.7 },
      sibling: made,
    });
    const sensor = await probe((wasm, slot) => wasm.physics_set_collider_sensor(slot, 1, true));
    const through = { slid: 2.2, peak: -30.8, rose: -6.2, stranger: true, touched: true };
    expect(sensor).toEqual({ target: through, sibling: made });
    const disabled = await probe((wasm, slot) => wasm.physics_set_collider_enabled(slot, 1, false));
    expect(disabled).toEqual({ target: { ...through, touched: false }, sibling: made });
    const restored = await probe((wasm, slot) => {
      wasm.physics_set_collider_material(slot, 1, 0, 0);
      wasm.physics_set_collider_material(slot, 1, 0.6, 0.8);
      wasm.physics_set_collider_sensor(slot, 1, true);
      wasm.physics_set_collider_sensor(slot, 1, false);
      wasm.physics_set_collider_enabled(slot, 1, false);
      wasm.physics_set_collider_enabled(slot, 1, true);
    });
    expect(restored).toEqual({ target: made, sibling: made });
    // A setter leaves what the other two set.
    const stillSensor = await probe((wasm, slot) => {
      wasm.physics_set_collider_sensor(slot, 1, true);
      wasm.physics_set_collider_material(slot, 1, 0, 0);
      wasm.physics_set_collider_enabled(slot, 1, false);
      wasm.physics_set_collider_enabled(slot, 1, true);
    });
    expect(stillSensor).toEqual(sensor);
    const stillDisabled = await probe((wasm, slot) => {
      wasm.physics_set_collider_enabled(slot, 1, false);
      wasm.physics_set_collider_material(slot, 1, 0, 0);
      wasm.physics_set_collider_sensor(slot, 1, true);
      wasm.physics_set_collider_sensor(slot, 1, false);
    });
    expect(stillDisabled).toEqual(disabled);
    // Two colliders of 1 kg. A disabled one leaves the body mass, the density stays.
    const world = await openWorld(0);
    const pair = world.body("dynamic", 0, 0, 0);
    // With a density given, a box still weighs as a sensor (#1991).
    world.box(pair, 0.5, 0.5, { colliderId: 1, offsetX: -2, density: 1 });
    world.box(pair, 0.5, 0.5, { colliderId: 2, offsetX: 2, density: 1 });
    const speedAfterImpulse = async () => {
      await world.advance(1);
      world.physics.setLinearVelocity(pair.entity, 0, 0);
      world.physics.applyImpulse(pair.entity, 2, 0);
      return world.speed(pair.entity);
    };
    world.wasm.physics_set_collider_material(pair.slot, 1, 0, 0);
    world.wasm.physics_set_collider_sensor(pair.slot, 1, true);
    near(await speedAfterImpulse(), 1, 0.01);
    world.wasm.physics_set_collider_enabled(pair.slot, 1, false);
    near(await speedAfterImpulse(), 2, 0.01);
    world.wasm.physics_set_collider_enabled(pair.slot, 1, true);
    near(await speedAfterImpulse(), 1, 0.01);
  });

  it("enabled on a disabled body", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(ENABLED);
    for (const enabledAgain of [true, false]) {
      const world = await openWorld();
      const floor = world.body("fixed", 0, -0.5);
      world.engine.addComponent(floor.entity, Marker, { v: 0 });
      const { slot, id } = world.box(floor, 20, 0.5, { colliderId: 10 });
      await world.advance(1);
      expect(setEntityDormant(world.engine, floor.entity, true)).toBe(true);
      await world.advance(1);
      world.wasm.physics_set_collider_enabled(slot, id, false);
      if (enabledAgain) world.wasm.physics_set_collider_enabled(slot, id, true);
      const passer = world.box(world.body("dynamic", 0, 1), 0.5, 0.5, {});
      await world.advance(60);
      expect(world.at(passer.entity).y).toBeLessThan(-1);
      expect(setEntityDormant(world.engine, floor.entity, false)).toBe(true);
      const late = world.box(world.body("dynamic", 5, 1), 0.5, 0.5, {});
      await world.advance(60);
      if (enabledAgain) near(world.at(late.entity).y, 0.5);
      else expect(world.at(late.entity).y).toBeLessThan(-1);
    }
    // The velocity the freeze kept is not lost.
    const calm = await openWorld(0);
    const mover = calm.box(calm.body("dynamic", 0, 0), 0.5, 0.5, { colliderId: 20 });
    calm.engine.addComponent(mover.entity, Marker, { v: 0 });
    calm.physics.setLinearVelocity(mover.entity, 1, 0);
    await calm.advance(1);
    expect(setEntityDormant(calm.engine, mover.entity, true)).toBe(true);
    await calm.advance(1);
    calm.wasm.physics_set_collider_enabled(mover.slot, mover.id, false);
    calm.wasm.physics_set_collider_enabled(mover.slot, mover.id, true);
    await calm.advance(10);
    expect(setEntityDormant(calm.engine, mover.entity, false)).toBe(true);
    await calm.advance(1);
    near(calm.speed(mover.entity), 1);
    // A body the step guard stopped, here for a NaN velocity.
    const world = await openWorld();
    const lost = world.box(world.body("dynamic", 0, 0), 0.5, 0.5, { colliderId: 10 });
    world.physics.setLinearVelocity(lost.entity, Number.NaN, 0);
    await world.advance(1);
    world.wasm.physics_set_collider_enabled(lost.slot, lost.id, false);
    world.wasm.physics_set_collider_enabled(lost.slot, lost.id, true);
    const passer = world.box(world.body("dynamic", 0, 2), 0.5, 0.5, {});
    await world.advance(60);
    expect(world.at(passer.entity).y).toBeLessThan(-1);
  });

  it("setters missing target", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(MATERIAL);
    const scene = await openScene(10, GRIP, -9.81, 7);
    const { slot, id } = scene.crate;
    const { wasm: bare } = await openEngine();
    for (const set of SETTERS) {
      for (const missing of [99, ALL]) {
        expect(thrown(() => set(scene.wasm, slot, missing))).toMatchObject({
          ...failure("COLLIDER_NOT_FOUND"),
          message: `no collider ${missing} is registered for slot ${slot}`,
        });
      }
      expect(thrown(() => set(scene.wasm, 31, id))).toMatchObject(failure("BODY_NOT_FOUND"));
      expect(thrown(() => set(bare, slot, id))).toMatchObject(failure("NOT_INITIALIZED"));
    }
    await scene.redrop(scene.crate.entity);
    near(scene.at(scene.crate.entity).y, 0.5);
    near(scene.speed(scene.crate.entity), 0);
  });

  it("material not finite", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(MATERIAL);
    const scene = await openScene(10, GRIP, -9.81, 7);
    const { slot, id } = scene.crate;
    const { wasm: bare } = await openEngine();
    const refused = {
      ...failure("INVALID_COLLIDER"),
      message: "collider refused: a value is not finite",
    };
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      for (const [friction, restitution] of [
        [value, 0],
        [0, value],
      ] as const) {
        const set = (wasm: Physics2DWasmBridge, at: number) => () =>
          wasm.physics_set_collider_material(at, id, friction, restitution);
        expect(thrown(set(scene.wasm, slot))).toMatchObject(refused);
        // The world is looked at first, then the numbers, then the target.
        expect(thrown(set(scene.wasm, 31))).toMatchObject(refused);
        expect(thrown(set(bare, slot))).toMatchObject(failure("NOT_INITIALIZED"));
      }
    }
    await scene.redrop(scene.crate.entity);
    near(scene.at(scene.crate.entity).y, 0.5);
    near(scene.speed(scene.crate.entity), 0);
  });

  it("setters two engines", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(MATERIAL);
    for (const set of SETTERS) {
      const changed = await openScene(10, GRIP, -9.81, 7);
      const kept = await openScene(10, GRIP, -9.81, 7);
      expect(changed.crate.slot).toBe(kept.crate.slot);
      set(changed.wasm, changed.crate.slot, changed.crate.id);
      await changed.advance(60);
      await kept.advance(60);
      const moved = changed.at(changed.crate.entity);
      expect(moved.x > 0.5 || moved.y < -1, `${moved.x}, ${moved.y}`).toBe(true);
      near(kept.at(kept.crate.entity).x, 0);
      near(kept.at(kept.crate.entity).y, 0.5);
    }
  });

  it("setters same value", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(MATERIAL);
    const material = (friction: number) => (wasm: Physics2DWasmBridge, slot: number) =>
      wasm.physics_set_collider_material(slot, 20, friction, 0);
    const enabled = (value: boolean) => (wasm: Physics2DWasmBridge, slot: number) =>
      wasm.physics_set_collider_enabled(slot, 20, value);
    const sensor = (value: boolean) => (wasm: Physics2DWasmBridge, slot: number) =>
      wasm.physics_set_collider_sensor(slot, 20, value);
    // The material the box was made with does not wake it: not one bit of its position moves.
    const asleep = await openScene(300, GRIP);
    const untouched = asleep.at(asleep.crate.entity);
    material(1)(asleep.wasm, asleep.crate.slot);
    await asleep.advance(60);
    expect(asleep.at(asleep.crate.entity)).toEqual(untouched);
    // [rest, gravity, set]: the values the box was made with or changed values that hold it,
    // then, without gravity, changed values that drop its contact.
    const cases = [
      [10, -9.81, material(1)],
      [300, -9.81, material(1)],
      [300, -9.81, material(0.8)],
      [300, -9.81, enabled(true)],
      [300, -9.81, sensor(false)],
      [10, 0, enabled(false)],
      [10, 0, sensor(true)],
    ] as const;
    for (const [rest, gravityY, set] of cases) {
      const scene = await openScene(rest, GRIP, gravityY);
      const { slot, entity } = scene.crate;
      set(scene.wasm, slot);
      await scene.advance(rest);
      scene.contacts.length = 0;
      const before = scene.at(entity);
      set(scene.wasm, slot);
      await scene.advance(60);
      near(scene.at(entity).x, before.x, 1e-3);
      near(scene.at(entity).y, before.y, 1e-3);
      expect(scene.contacts).toEqual([]);
    }
  });
});
