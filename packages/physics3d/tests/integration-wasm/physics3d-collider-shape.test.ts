/**
 * The collider shape setter on the real WASM. A body settles at the height of its new shape, and
 * everything else about the collider stays.
 */
import { afterEach, describe, expect, it } from "vitest";

import { PHYSICS3D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { disposeWorlds, openEngine, openWorld, thrown, type World } from "../support/build-world";
import { ALL, openRest } from "../support/collider-world";

const SHAPE = "physics3d_set_collider_shape";
const BOX = 0;
const BALL = 1;
const CAPSULE = 2;
/** `physics3d_get_sensor_state` with one contact: active, count 1. */
const INSIDE = (1n << 32n) | 1n;

afterEach(disposeWorlds);

/** The distance to the first collider on a ray, or `null` when it meets none. */
function ray(
  wasm: World["wasm"],
  from: readonly [number, number, number],
  to: readonly [number, number, number],
): number | null {
  const [hit, , distance] = wasm.physics3d_cast_ray(...from, ...to, 20, ALL, ALL, true, 0xffffffff);
  return hit === 1 && distance !== undefined ? Math.round(distance * 100) / 100 : null;
}

/** The x speed an impulse of 6 gives the body from rest: 6 over its mass. */
function push(world: World, slot: number): number {
  world.wasm.physics3d_set_linear_velocity(slot, 0, 0, 0, 0);
  world.wasm.physics3d_apply_impulse(slot, 6, 0, 0);
  return world.state(slot)?.[7] ?? Number.NaN;
}

/** Three boxes dropped askew on a floor, beside a lone box that changes shape or not. */
async function pileAfter(change: boolean) {
  const world = await openWorld();
  world.floor();
  const lone = world.slot();
  const cube = { a: 0.5, b: 0.5, c: 0.5 };
  world.build([{ slot: lone, mass: 1, gravityScale: 0, pose: [30, 20, 0], colliders: [cube] }]);
  world.step(1);
  // The same shape again: only the step that follows differs from a step with no change.
  if (change) world.wasm.physics3d_set_collider_shape(lone, 0, BOX, 0.5, 0.5, 0.5);
  world.step(1);
  const pile = (
    [
      [0, 0.6, 0],
      [0.3, 1.75, 0],
      [-0.2, 2.9, 0.2],
    ] as const
  ).map((pose) => {
    const slot = world.slot();
    world.build([{ slot, mass: 1, pose, colliders: [cube] }]);
    return slot;
  });
  return Array.from({ length: 90 }, () => {
    world.step(1);
    return pile.map((slot) => world.state(slot));
  });
}

describe("physics3d collider shape setter through the real WASM", () => {
  it("each shape rests at its height", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    for (const mesh of [false, true]) {
      for (const asleep of [false, true]) {
        const scene = await openRest({ target: "body", asleep, mesh });
        // Off the edge the two triangles share: Rapier gives no contact to a capsule across it.
        const [x, z] = mesh ? [5, 1] : [0, 0];
        if (mesh) {
          scene.wasm.physics3d_set_body_state(scene.body, x, 0.5, z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0);
          scene.step(asleep ? 240 : 30);
        }
        expect(scene.asleep()).toBe(asleep);
        // Kind, sizes, height at rest, then half widths along x and z at that height.
        for (const [kind, a, b, c, rest, wide, deep] of [
          [BALL, 0.3, 0, 0, 0.3, 0.3, 0.3],
          [CAPSULE, 0.2, 0.6, 0, 0.8, 0.2, 0.2],
          [BOX, 0.4, 0.2, 0.7, 0.2, 0.4, 0.7],
          [CAPSULE, 0.5, 0.5, 0, 1, 0.5, 0.5],
          [BOX, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
        ] as const) {
          scene.wasm.physics3d_set_collider_shape(scene.body, 0, kind, a, b, c);
          scene.step(120);
          expect(scene.y()).toBeCloseTo(rest, 2);
          expect(ray(scene.wasm, [x - 5, rest, z], [1, 0, 0])).toBeCloseTo(5 - wide, 1);
          expect(ray(scene.wasm, [x, rest, z - 5], [0, 0, 1])).toBeCloseTo(5 - deep, 1);
        }
      }
    }
  });

  it("a resized box settles", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    for (const asleep of [false, true]) {
      for (const [target, a, b, c, rest] of [
        ["body", 0.3, 0.3, 0.3, 0.3],
        ["body", 0.8, 0.8, 0.8, 0.8],
        // The ground is centred at -0.5: its top moves with its half height.
        ["ground", 40, 0.2, 40, 0.2],
        ["ground", 40, 0.8, 40, 0.8],
      ] as const) {
        const scene = await openRest({ target, asleep });
        scene.wasm.physics3d_set_collider_shape(scene.slot, 0, BOX, a, b, c);
        scene.step(180);
        expect(scene.y()).toBeCloseTo(rest, 2);
      }
    }
  });

  it("mass follows and the rest stays", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    const world = await openWorld();
    const { wasm } = world;
    const [dense, weighed, platform] = [world.slot(), world.slot(), world.slot()];
    const cube = { a: 0.5, b: 0.5, c: 0.5 };
    const side = { a: 1, b: 0.5, c: 1, restitution: 1, membership: 2, filter: 4, flags: 2 };
    world.build([
      { slot: dense, pose: [-20, 10, 0], colliders: [{ ...cube, density: 2 }] },
      { slot: weighed, mass: 3, pose: [20, 10, 0], colliders: [cube] },
      {
        slot: platform,
        kind: 0,
        pose: [0, 0, 0],
        // A one-way target, its one-way sibling, and a sensor above.
        colliders: [
          { ...side, x: -6 },
          { ...side, x: 6 },
          { ...cube, y: 3, flags: 1 },
        ],
      },
    ]);
    world.step(1);
    expect(push(world, dense)).toBeCloseTo(3, 4);
    expect(push(world, weighed)).toBeCloseTo(2, 4);
    wasm.physics3d_set_collider_shape(dense, 0, BOX, 1, 0.5, 0.5);
    wasm.physics3d_set_collider_shape(weighed, 0, BOX, 1, 0.5, 0.5);
    wasm.physics3d_set_collider_shape(platform, 0, BOX, 2, 0.5, 1);
    wasm.physics3d_set_collider_shape(platform, 2, BALL, 1, 0, 0);
    world.step(1);
    expect(push(world, dense)).toBeCloseTo(1.5, 4);
    expect(push(world, weighed)).toBeCloseTo(2, 4);
    wasm.physics3d_remove_body(dense);
    wasm.physics3d_remove_body(weighed);

    // The offsets stay: only the target is wider.
    const down = [0, -1, 0] as const;
    expect([-7.5, 7.5, 6.9].map((x) => ray(wasm, [x, 1.5, 0], down))).toEqual([1, null, 1]);

    const ball = (x: number, y: number, vy: number, membership: number, filter: number) => {
      const slot = world.slot();
      const colliders = [{ kind: 1, a: 0.25, restitution: 1, membership, filter }];
      world.build([{ slot, mass: 1, pose: [x, y, 0], vy, fixedRotation: true, colliders }]);
      return slot;
    };
    const dropped = ball(-7.5, 2, 0, 4, 2);
    const rising = [ball(-6, -2, 12, 4, 2), ball(6, -2, 12, 4, 2)];
    const stranger = ball(-4.5, 2, 0, 8, ALL);
    const sensed = ball(0.9, 5, 0, ALL, ALL);
    let [low, peak] = [Number.POSITIVE_INFINITY, 0];
    const highest = rising.map(() => -2);
    const events = [];
    const states = new Set<bigint>();
    for (let frame = 0; frame < 90; frame += 1) {
      events.push(...world.step(1));
      const y = world.y(dropped);
      peak = y < low ? y : Math.max(peak, y);
      low = Math.min(low, y);
      rising.forEach((slot, at) => (highest[at] = Math.max(highest[at] ?? -2, world.y(slot))));
      states.add(wasm.physics3d_get_sensor_state(platform, 2));
    }
    // Restitution stays: the ball bounces back high. One-way stays: both rising balls cross.
    expect(low).toBeGreaterThan(0.5);
    expect(peak).toBeGreaterThan(1.5);
    for (const top of highest) expect(top).toBeGreaterThan(2);
    // Groups stay: the stranger falls through.
    expect(world.y(stranger)).toBeLessThan(-2);
    // The id stays in the events, and the sensor is still one, with its new shape.
    const ids = events
      .filter((event) => event.slotA === dropped || event.slotB === dropped)
      .map((event) => (event.slotA === platform ? event.aColliderId : event.bColliderId));
    expect(ids[0]).toBe(0);
    expect(states.has(INSIDE)).toBe(true);
    expect(world.y(sensed)).toBeLessThan(0);
  });

  it("a lasting contact is silent", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    for (const asleep of [false, true]) {
      const world = await openWorld();
      const { wasm } = world;
      const ground = world.slot();
      const slab = { a: 40, b: 0.5, c: 40 };
      world.build([{ slot: ground, kind: 0, pose: [0, -0.5, 0], colliders: [slab] }]);
      const cube = { a: 0.5, b: 0.5, c: 0.5 };
      const [low, high, otherLow, otherHigh] = [-5, -5, 5, 5].map((x, at) => {
        const slot = world.slot();
        const pose = [x, at % 2 === 0 ? 0.5 : 1.5, 0] as const;
        world.build([{ slot, mass: 1, pose, fixedRotation: true, colliders: [cube] }]);
        return slot;
      });
      const zone = world.slot();
      const room = { a: 2, b: 2, c: 2, flags: 1 };
      world.build([{ slot: zone, kind: 0, pose: [-5, 1, 0], colliders: [room] }]);
      world.step(asleep ? 240 : 30);
      const pile = [low, high, otherLow, otherHigh].map((slot) => slot ?? Number.NaN);
      expect(pile.map((slot) => wasm.physics3d_is_body_sleeping(slot))).toEqual(
        pile.map(() => asleep),
      );
      const heights = pile.map((slot) => world.y(slot));
      // Each new shape keeps the faces in contact where they are.
      wasm.physics3d_set_collider_shape(ground, 0, BOX, 50, 0.5, 50);
      wasm.physics3d_set_collider_shape(low ?? Number.NaN, 0, BOX, 0.6, 0.5, 0.6);
      wasm.physics3d_set_collider_shape(high ?? Number.NaN, 0, BOX, 0.4, 0.5, 0.4);
      wasm.physics3d_set_collider_shape(zone, 0, BOX, 3, 3, 3);
      expect(world.step(60)).toEqual([]);
      // Active with 3 contacts: the two cubes, and the fixed ground, which a sensor reports too.
      expect(wasm.physics3d_get_sensor_state(zone, 0)).toBe((1n << 32n) | 3n);
      pile.forEach((slot, at) => expect(world.y(slot)).toBeCloseTo(heights[at] ?? 0, 3));
    }
  });

  it("a refused shape is inert", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    const scene = await openRest({ target: "body", asleep: true });
    const { wasm, body } = scene;
    const before = scene.world.state(body);
    const set =
      (slot: number, id: number, kind: number, a: number, b: number, c: number, on = wasm) =>
      () =>
        on.physics3d_set_collider_shape(slot, id, kind, a, b, c);
    const refused = (message: string) => ({ code: "PHYSICS3D:INVALID_COLLIDER", message });
    const bad = [
      [Number.NaN, "collider refused: a value is not finite"],
      [Number.POSITIVE_INFINITY, "collider refused: a value is not finite"],
      [Number.NEGATIVE_INFINITY, "collider refused: a value is not finite"],
      [-1, "collider refused: a value must not be negative"],
      [1e9 + 64, "collider refused: a value is larger than the accepted magnitude"],
    ] as const;
    // The known collider, then two unknown ones: kind and sizes are refused before the lookup.
    for (const [slot, id] of [
      [body, 0],
      [body, 7],
      [200, 0],
    ] as const) {
      expect(thrown(set(slot, id, 3, 1, 1, 1))).toMatchObject(
        refused("collider refused: the shape kind is outside 0, 1, and 2"),
      );
      for (const [value, message] of bad) {
        for (const [kind, read] of [
          [BOX, 3],
          [BALL, 1],
          [CAPSULE, 2],
        ] as const) {
          for (let at = 0; at < read; at += 1) {
            const sizes = [0.2, 0.2, 0.2];
            sizes[at] = value;
            const [a = 0, b = 0, c = 0] = sizes;
            expect(thrown(set(slot, id, kind, a, b, c))).toMatchObject(refused(message));
          }
        }
      }
    }
    for (const [slot, id] of [
      [body, 7],
      [200, 0],
    ] as const) {
      expect(thrown(set(slot, id, BOX, 0.2, 0.2, 0.2))).toMatchObject({
        code: "PHYSICS3D:COLLIDER_NOT_FOUND",
        message: `no collider ${id} is registered for slot ${slot}`,
      });
    }
    expect(scene.step(30)).toEqual([]);
    expect([scene.asleep(), scene.world.state(body)]).toEqual([true, before]);
    expect(ray(wasm, [-5, 0.5, 0], [1, 0, 0])).toBe(4.5);

    // A size the kind does not read is not checked, and 0 and the max pass.
    for (const call of [
      set(body, 0, BALL, 0.5, Number.NaN, -1),
      set(body, 0, CAPSULE, 0.5, 0.5, Number.NaN),
      set(body, 0, BOX, 0, 0, 0),
      set(body, 0, BOX, 1e9, 1e9, 1e9),
    ]) {
      expect(thrown(call)).toBeUndefined();
    }

    const bare = await openEngine();
    for (const [kind, size] of [
      [BOX, 0.5],
      [3, 0.5],
      [BALL, Number.NaN],
    ] as const) {
      expect(thrown(set(0, 0, kind, size, size, size, bare.wasm))).toMatchObject({
        code: "PHYSICS3D:NOT_INITIALIZED",
      });
    }
  });

  it("engines stay apart", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    const at = { target: "body", asleep: false } as const;
    const [one, other] = [await openRest(at), await openRest(at)];
    expect(one.body).toBe(other.body);
    one.wasm.physics3d_set_collider_shape(one.body, 0, BALL, 0.3, 0, 0);
    one.step(120);
    other.step(120);
    expect([one.y(), other.y()].map((y) => Math.round(y * 100) / 100)).toEqual([0.3, 0.5]);
  });

  it("later contacts are unchanged", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    expect(await pileAfter(true)).toEqual(await pileAfter(false));
  });
});
