/**
 * The collider shape setter on the real WASM. Each case first asserts the export it needs.
 */
import { afterEach, describe, expect, it } from "vitest";

import { entityIndex } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { defineCollisions } from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type { ColliderOptions, Physics2DAPI } from "../../src/types/index";

const ALL = 0xffff_ffff;
const SHAPE = "physics_set_collider_shape";
const BOX = 0;
const BALL = 1;
const CAPSULE = 2;
/** Frames of rest before the change: the box is awake after 10, asleep after 300. */
const RESTS = [10, 300] as const;
/** The platform holds the visitors, which pass each other. The stranger touches nothing. */
const Groups = defineCollisions({ platform: ["visitor"], visitor: [], stranger: [] });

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
  const body = (type: "fixed" | "dynamic", x: number, y: number, mass = 1, turns = false) => {
    const entity = engine.createEntity();
    physics.addRigidBody(entity, type, x, y, { mass, fixedRotation: !turns });
    return { entity, slot: entityIndex(entity) };
  };
  /** A body with one box collider of half extents `hw`, `hh`. */
  const box = (at: ReturnType<typeof body>, hw: number, hh: number, opts: ColliderOptions = {}) => {
    physics.addBoxCollider(at.entity, hw, hh, opts);
    return { ...at, id: opts.colliderId ?? ALL };
  };
  const at = ({ entity }: ReturnType<typeof body>) =>
    physics.getPosition(entity) ?? { x: Number.NaN, y: Number.NaN };
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  return { wasm, physics, contacts, body, box, at, advance };
}

/** The ground (id 10, top face at y = 0) and a box (id 20) at rest on it. */
async function openScene(rest: number) {
  const world = await openWorld();
  const ground = world.box(world.body("fixed", 0, -0.5), 20, 0.5, { colliderId: 10 });
  const crate = world.box(world.body("dynamic", 0, 0.5), 0.5, 0.5, { colliderId: 20 });
  await world.advance(rest);
  world.contacts.length = 0;
  /** Sets the shape of the box or of the ground. */
  const set = (kind: number, a: number, b: number, on = crate) =>
    world.wasm.physics_set_collider_shape(on.slot, on.id, kind, a, b);
  return { ...world, ground, crate, set };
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
  const ball = (x: number, y: number, opts: ColliderOptions) => {
    const at = world.body("dynamic", x, y);
    world.physics.addBallCollider(at.entity, 0.25, opts);
    return at;
  };
  const sides = [-6, 6].map((x) => {
    const slider = world.box(world.body("dynamic", x - 1.5, 0.76), 0.25, 0.25, other);
    const dropped = ball(x, 2, { ...other, restitution: 1, colliderId: 7 });
    const rising = ball(x + 1.5, -3, other);
    const stranger = ball(x + 0.75, 2, { group: Groups.stranger });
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
      const { y } = world.at(side.dropped);
      side.peak = y < side.low ? y : Math.max(side.peak, y);
      side.low = Math.min(side.low, y);
    }
  }
  const round = (value: number) => Math.round(value * 10) / 10;
  const [target, sibling] = sides.map((side, index) => ({
    slid: round(world.at(side.slider).x - side.x),
    peak: round(side.peak),
    rose: round(Math.max(-9, world.at(side.rising).y)),
    stranger: world.at(side.stranger).y < -2,
    touched: world.contacts.includes(`${index + 1}-7 true`),
  }));
  /** Whether the platform covers each point: the edges of the target, then of the sibling. */
  const covers = [-8.25, -3.75, 3.75, 8.25].map((x) => world.physics.pointQuery(x, 0).length > 0);
  return { target, sibling, covers };
}

describe("physics2d collider shape setter through the real WASM", () => {
  it("shape kinds", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    for (const rest of RESTS) {
      for (const [kind, a, b, y] of [
        [BALL, 0.3, 0, 0.3],
        [CAPSULE, 0.2, 0.6, 0.8],
        [BOX, 0.4, 0.2, 0.2],
        [CAPSULE, 0.5, 0.5, 1],
      ] as const) {
        const scene = await openScene(rest);
        scene.set(kind, a, b);
        await scene.advance(120);
        near(scene.at(scene.crate).y, y);
        if (a === 0.2) {
          // The radius is 0.2 and the half height 0.6, not the reverse.
          expect(scene.physics.pointQuery(0.1, 0.8)).toEqual([scene.crate.entity]);
          expect(scene.physics.pointQuery(0.4, 0.8)).toEqual([]);
        }
        if (y !== 1) continue;
        scene.set(BOX, 0.5, 0.5);
        await scene.advance(120);
        near(scene.at(scene.crate).y, 0.5);
      }
    }
  });

  it("shape resize", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    for (const rest of RESTS) {
      for (const [on, a, b, y] of [
        ["crate", 0.3, 0.3, 0.3],
        ["crate", 0.8, 0.8, 0.8],
        ["ground", 20, 0.2, 0.2],
        ["ground", 20, 0.8, 0.8],
      ] as const) {
        const scene = await openScene(rest);
        scene.set(BOX, a, b, scene[on]);
        await scene.advance(120);
        near(scene.at(scene.crate).y, y);
      }
    }
  });

  it("shape keeps the rest", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    const made = { slid: -1.1, peak: 1.5, rose: 0.8, stranger: true, touched: true };
    const wider = await probe((wasm, slot) =>
      wasm.physics_set_collider_shape(slot, 1, BOX, 2.5, 0.5),
    );
    expect(wider).toEqual({ target: made, sibling: made, covers: [true, true, false, false] });
    // A sensor stays one: the box it grows to reach reports it and falls through.
    const world = await openWorld();
    const zone = world.box(world.body("fixed", 0, 0), 1, 0.5, { colliderId: 1, isSensor: true });
    const faller = world.box(world.body("dynamic", 2, 2), 0.5, 0.5, { colliderId: 20 });
    await world.advance(1);
    world.wasm.physics_set_collider_shape(zone.slot, 1, BOX, 3, 0.5);
    await world.advance(90);
    expect(world.contacts).toEqual(["1-20 true", "1-20 false"]);
    expect(world.at(faller).y).toBeLessThan(-1);
  });

  it("shape mass", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    const world = await openWorld(0);
    for (const [x, density] of [
      [0, 1],
      [5, 4],
    ] as const) {
      const made = { colliderId: 20, density };
      const crate = world.box(world.body("dynamic", x, 0, 0), 0.5, 0.5, made);
      const speedAfterImpulse = async () => {
        await world.advance(1);
        world.physics.setLinearVelocity(crate.entity, 0, 0);
        world.physics.applyImpulse(crate.entity, 2, 0);
        return world.physics.getLinearVelocity(crate.entity)?.x ?? Number.NaN;
      };
      near(await speedAfterImpulse(), 2 / density, 0.01);
      world.wasm.physics_set_collider_shape(crate.slot, 20, BOX, 1, 0.5);
      near(await speedAfterImpulse(), 1 / density, 0.01);
    }
  });

  it("shape no event", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    for (const rest of RESTS) {
      for (const [on, kind, a, b, y] of [
        ["crate", BOX, 0.5, 0.5, 0.5],
        ["crate", BOX, 0.8, 0.8, 0.8],
        ["crate", CAPSULE, 0.5, 0.5, 1],
        ["ground", BOX, 20, 0.8, 0.8],
      ] as const) {
        const scene = await openScene(rest);
        scene.set(kind, a, b, scene[on]);
        await scene.advance(rest + 120);
        expect(scene.contacts).toEqual([]);
        const before = scene.at(scene.crate);
        near(before.y, y);
        scene.set(kind, a, b, scene[on]);
        await scene.advance(60);
        near(scene.at(scene.crate).x, before.x, 1e-3);
        near(scene.at(scene.crate).y, before.y, 1e-3);
        expect(scene.contacts).toEqual([]);
      }
    }
  });

  it("shape twice, still pile", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    for (const rest of RESTS) {
      const scene = await openScene(1);
      const pile = [0.5, 1.5, 2.5].map((y) => scene.box(scene.body("dynamic", 8, y), 0.5, 0.5));
      await scene.advance(rest);
      const before = pile.map(scene.at);
      for (const half of [0.3, 0.8]) {
        scene.set(BOX, half, half);
        await scene.advance(120);
        near(scene.at(scene.crate).y, half);
      }
      for (const [index, one] of pile.entries()) {
        near(scene.at(one).x, before[index]?.x ?? Number.NaN, 5e-3);
        near(scene.at(one).y, before[index]?.y ?? Number.NaN, 5e-3);
      }
    }
  });

  it("shape restores solver", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    const [changed, kept] = await Promise.all(
      [true, false].map(async (change) => {
        const world = await openWorld(-9.81, 3);
        const lone = world.box(world.body("fixed", 100, 100), 0.5, 0.5, { colliderId: 1 });
        await world.advance(1);
        if (change) world.wasm.physics_set_collider_shape(lone.slot, 1, BALL, 0.3, 0);
        await world.advance(1);
        world.box(world.body("fixed", 0, -0.5), 20, 0.5);
        const pile = [0.5, 1.5, 2.5, 3.5, 4.5].map((y) =>
          world.box(world.body("dynamic", 0, y, 1, true), 0.5, 0.5),
        );
        await world.advance(90);
        return pile.map(world.at);
      }),
    );
    expect(changed).toEqual(kept);
  });

  it("shape missing target", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    const { wasm, crate } = await openScene(10);
    const { wasm: bare } = await openEngine();
    for (const missing of [99, ALL]) {
      const run = () => wasm.physics_set_collider_shape(crate.slot, missing, BALL, 0.3, 0);
      expect(thrown(run)).toMatchObject({
        ...failure("COLLIDER_NOT_FOUND"),
        message: `no collider ${missing} is registered for slot ${crate.slot}`,
      });
    }
    const noBody = () => wasm.physics_set_collider_shape(31, 20, BALL, 0.3, 0);
    expect(thrown(noBody)).toMatchObject(failure("BODY_NOT_FOUND"));
    const noWorld = () => bare.physics_set_collider_shape(crate.slot, 20, BALL, 0.3, 0);
    expect(thrown(noWorld)).toMatchObject(failure("NOT_INITIALIZED"));
  });

  it("shape bad values", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    const scene = await openScene(10);
    const { wasm: bare } = await openEngine();
    const unknown = "the shape kind is outside 0, 1, and 2";
    const cases: [number, number, number, string][] = [
      [3, 0.3, 0.3, unknown],
      [256, 0.3, 0.3, unknown],
      [3, Number.NaN, -1, unknown],
    ];
    for (const [value, reason] of [
      [Number.NaN, "a value is not finite"],
      [Number.POSITIVE_INFINITY, "a value is not finite"],
      [Number.NEGATIVE_INFINITY, "a value is not finite"],
      [-0.1, "a value must not be negative"],
      [1e7 + 1, "a value is larger than the accepted magnitude"],
    ] as const) {
      cases.push([BALL, value, 0.3, reason]);
      for (const kind of [BOX, CAPSULE]) {
        cases.push([kind, value, 0.3, reason], [kind, 0.3, value, reason]);
      }
    }
    for (const [kind, a, b, reason] of cases) {
      const refused = { ...failure("INVALID_COLLIDER"), message: `collider refused: ${reason}` };
      const set = (wasm: Physics2DWasmBridge, slot: number) => () =>
        wasm.physics_set_collider_shape(slot, 20, kind, a, b);
      expect(thrown(set(scene.wasm, scene.crate.slot)), `${kind} ${a} ${b}`).toMatchObject(refused);
      // The world is looked at first, then the kind and the sizes, then the target.
      expect(thrown(set(scene.wasm, 31))).toMatchObject(refused);
      expect(thrown(set(bare, scene.crate.slot))).toMatchObject(failure("NOT_INITIALIZED"));
    }
    scene.physics.teleportBody(scene.crate.entity, 0, 3);
    await scene.advance(120);
    near(scene.at(scene.crate).y, 0.5);
  });

  it("shape accepted sizes", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    for (const [kind, a, b, y] of [
      [BALL, 0.3, Number.NaN, 0.3],
      [BALL, 0.3, -1, 0.3],
      [BOX, 0, 0, 0],
      [BALL, 0, 0, 0],
      [CAPSULE, 0, 0, 0],
    ] as const) {
      const scene = await openScene(10);
      scene.set(kind, a, b);
      await scene.advance(120);
      near(scene.at(scene.crate).y, y);
    }
    const scene = await openScene(10);
    scene.set(BOX, 1e7, 0.5, scene.ground);
    await scene.advance(120);
    near(scene.at(scene.crate).y, 0.5);
    for (const [kind, b] of [
      [BALL, 0],
      [CAPSULE, 1e7],
    ] as const) {
      const world = await openWorld(0);
      const lone = world.box(world.body("fixed", 0, 0), 0.5, 0.5, { colliderId: 1 });
      await world.advance(1);
      expect(world.physics.pointQuery(1000, 0)).toEqual([]);
      world.wasm.physics_set_collider_shape(lone.slot, 1, kind, 1e7, b);
      await world.advance(1);
      expect(world.physics.pointQuery(1000, 0)).toEqual([lone.entity]);
    }
  });

  it("shape two engines", async () => {
    expect(PHYSICS2D_WASM_EXPORTS).toContain(SHAPE);
    const changed = await openScene(10);
    const kept = await openScene(10);
    expect(changed.crate.slot).toBe(kept.crate.slot);
    changed.set(BALL, 0.3, 0);
    await changed.advance(120);
    await kept.advance(120);
    near(changed.at(changed.crate).y, 0.3);
    near(kept.at(kept.crate).y, 0.5);
  });
});
