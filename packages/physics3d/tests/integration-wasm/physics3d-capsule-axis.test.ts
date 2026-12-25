/**
 * The axis of a 3D capsule on the real WASM: a capsule along X or Z lies down, by the flags of a
 * build record and by the `axis` argument of the add export.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import * as layout from "../../src/plugin/body-record";
import type { Collider } from "../support/body-record";
import { disposeWorlds, openWorld, thrown, type World } from "../support/build-world";
import { ALL } from "../support/collider-world";

type Vec = readonly [number, number, number];

/** Radius 0.5, half height 1: a capsule along Y reaches 0.5 from its centre in X and Z. */
const CAPSULE: Collider = { kind: 2, a: 0.5, b: 1 };
const ORIGIN: Vec = [0, 0, 0];
/** Points over the end of a capsule along X or Z, where a capsule along Y is not. */
const END_X: Vec = [0.9, 0, 0];
const END_Z: Vec = [0, 0, 0.9];
/** A ball of radius 0.25 rests at `radius + 0.25` on a lying capsule. */
const LYING = 0.75;
/** A ball of radius 0.25 rests at `half height + radius + 0.25` on an upright one. */
const UPRIGHT = 1.75;

afterEach(disposeWorlds);

/** A ball of radius 0.25 and mass 1. */
function ball(world: World, pose: Vec, vy = 0): number {
  const slot = world.slot();
  const colliders = [{ kind: 1, a: 0.25 }];
  world.build([{ slot, mass: 1, pose, vy, fixedRotation: true, colliders }]);
  return slot;
}

/** A fixed body at `[x, 0, 0]` with one collider of id 0, made by the record. */
function fixed(world: World, x: number, collider: Collider): number {
  const slot = world.slot();
  world.build([{ slot, kind: 0, pose: [x, 0, 0], colliders: [collider] }]);
  return slot;
}

/** Adds the capsule of id 0 by the export, with its late arguments. */
function add(world: World, slot: number, axis?: number, oneWay?: number, offset = ORIGIN): void {
  const [x, y, z] = offset;
  const rest = [false, 0.5, 0, ALL, ALL, 0, oneWay, axis] as const;
  world.wasm.physics3d_add_capsule_collider(slot, 0.5, 1, x, y, z, ...rest);
}

/** A fixed body at `[x, 0, 0]` with the capsule of the export. */
function exported(world: World, x: number, axis?: number): number {
  const slot = world.slot();
  world.build([{ slot, kind: 0, pose: [x, 0, 0] }]);
  add(world, slot, axis);
  return slot;
}

/**
 * Drops one ball over `end` and one on the middle of the platform at `[x, 0, 0]`, and returns
 * their heights after two seconds.
 */
function drop(world: World, platforms: readonly number[], end: Vec): [number, number][] {
  const balls = platforms.map((x) => {
    const over = ball(world, [x + end[0], 2.5, end[2]]);
    return [over, ball(world, [x, 2.5, 0])] as const;
  });
  world.step(120);
  return balls.map(([over, middle]) => [world.y(over), world.y(middle)]);
}

function expectLying([end, middle]: [number, number] = [Number.NaN, Number.NaN]): void {
  expect(end).toBeCloseTo(LYING, 1);
  expect(middle).toBeCloseTo(LYING, 1);
}

/** The end ball fell past the capsule, the middle one stands on its top. */
function expectUpright([end, middle]: [number, number] = [Number.NaN, Number.NaN]): void {
  expect(end).toBeLessThan(-5);
  expect(middle).toBeCloseTo(UPRIGHT, 1);
}

async function holdsAlong(flag: number, axis: number, end: Vec): Promise<void> {
  const world = await openWorld();
  fixed(world, 0, { ...CAPSULE, flags: flag });
  exported(world, 10, axis);
  exported(world, 20);
  const [record, late, without] = drop(world, [0, 10, 20], end);
  expectLying(record);
  expectLying(late);
  expectUpright(without);
}

describe("physics3d capsule axis through the real WASM", () => {
  it("the axis bits are 4 and 8", () => {
    expect([layout.COLLIDER_FLAG_AXIS_X, layout.COLLIDER_FLAG_AXIS_Z]).toEqual([4, 8]);
  });

  it("a capsule along X holds a ball", async () => {
    await holdsAlong(layout.COLLIDER_FLAG_AXIS_X, 1, END_X);
  });

  it("a capsule along Z holds a ball", async () => {
    await holdsAlong(layout.COLLIDER_FLAG_AXIS_Z, 2, END_Z);
  });

  it("unused axis bits are ignored", async () => {
    const { COLLIDER_FLAG_AXIS_X: alongX, COLLIDER_FLAG_AXIS_Z: alongZ } = layout;
    for (const end of [END_X, END_Z]) {
      const world = await openWorld();
      fixed(world, 0, { ...CAPSULE, flags: alongX | alongZ });
      fixed(world, 10, { ...CAPSULE, flags: alongX });
      const [both, onlyX] = drop(world, [0, 10], end);
      expectUpright(both);
      if (end === END_X) expectLying(onlyX);
    }
    // A thin box and a ball, each with each bit: their tops stay where they are.
    for (const flags of [alongX, alongZ]) {
      const world = await openWorld();
      fixed(world, 0, { a: 2, b: 0.1, c: 0.5, flags });
      fixed(world, 10, { kind: 1, a: 1, flags });
      const [box, sphere] = drop(world, [0, 10], [1.5, 0, 0]);
      expect(box?.[0]).toBeCloseTo(0.35, 1);
      expect(box?.[1]).toBeCloseTo(0.35, 1);
      expect(sphere?.[0]).toBeLessThan(-5);
      expect(sphere?.[1]).toBeCloseTo(1.25, 1);
    }
  });

  it("a bad axis is refused", async () => {
    const world = await openWorld();
    const slot = world.slot();
    world.build([{ slot, kind: 0, pose: [0, 0, 0] }]);
    for (const axis of [3, 4_294_967_295]) {
      expect(thrown(() => add(world, slot, axis))).toMatchObject({
        code: "PHYSICS3D:INVALID_COLLIDER",
        message: "collider refused: the capsule axis is outside 0, 1, and 2",
      });
    }
    // Nothing was inserted: the same id is free, and axis 0 is Y.
    add(world, slot, 0);
    fixed(world, 10, { ...CAPSULE, flags: layout.COLLIDER_FLAG_AXIS_X });
    const [zero, lying] = drop(world, [0, 10], END_X);
    expectUpright(zero);
    expectLying(lying);
  });

  it("one-way and offset act on a lying capsule", async () => {
    const offset: Vec = [3, 1, 0];
    const world = await openWorld();
    const flags = layout.COLLIDER_FLAG_AXIS_X | layout.COLLIDER_FLAG_ONE_WAY;
    fixed(world, 0, { ...CAPSULE, x: 3, y: 1, flags });
    const late = world.slot();
    world.build([{ slot: late, kind: 0, pose: [10, 0, 0] }]);
    add(world, late, 2, 1, offset);
    // Each ball starts under the end of its capsule and goes up.
    const balls = [ball(world, [3.9, -1, 0], 10), ball(world, [13, -1, 0.9], 10)];
    world.step(180);
    for (const slot of balls) expect(world.y(slot)).toBeCloseTo(1 + LYING, 1);
  });

  it("one-way comments name the held side", () => {
    const url = new URL("../../src/plugin/wasm-exports.generated.ts", import.meta.url);
    const text = readFileSync(url, "utf8").replaceAll("*", "").replace(/\s+/g, " ");
    const sentence =
      "Not `0`: bodies cross the collider from below and are held on its upper side, " +
      "the local Y side against gravity.";
    // The box, the sphere and the capsule.
    expect(text.split(sentence)).toHaveLength(4);
  });
});
