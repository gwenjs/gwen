/** The normal of a 2D collision event: world space, unit length, from A to B. Real WASM, 60 Hz. */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex } from "@gwenjs/schema";

import "../../src/augment";
import type { CollisionEvent, InternalCollisionEvent } from "../../src/types/index";
import { disposeWorlds, openWorld, type World } from "../support/build-world";
import type { Body, Collider } from "../support/body-record";

afterEach(disposeWorlds);

const FIXED = 0;
const DYNAMIC = 1;
const KINEMATIC = 2;

const isSlotted = (event: CollisionEvent): event is CollisionEvent & InternalCollisionEvent =>
  "slotA" in event;

/** The events of the last step, as the plugin's batch gives them. */
const batchOf = (world: World) =>
  world.engine.inject("physics2d").getCollisionEventsBatch().events.filter(isSlotted);

/** A body with one collider, through the public API. */
function add(
  world: World,
  kind: "fixed" | "dynamic",
  x: number,
  y: number,
  opts: { colliderId?: number; isSensor?: boolean; hw?: number } = {},
) {
  const physics = world.engine.inject("physics2d");
  const id = world.engine.createEntity();
  const { hw = 0.5, ...collider } = opts;
  physics.addRigidBody(id, kind, x, y);
  physics.addBoxCollider(id, hw, 0.5, collider);
  return id;
}

/** `[x, y]` to the nearest integer, seen from the lower slot to the higher one. */
function toHigherSlot(event: InternalCollisionEvent): readonly number[] {
  const sign = event.slotA < event.slotB ? 1 : -1;
  const { x, y } = event.normal ?? { x: Number.NaN, y: Number.NaN };
  return [Math.round(x * sign) + 0, Math.round(y * sign) + 0];
}

/** A box falls on a floor. The slot of the box and the first event of the landing. */
async function land(boxFirst: boolean) {
  const world = await openWorld();
  const floor = () => add(world, "fixed", 0, -0.5, { hw: 10 });
  const box = () => add(world, "dynamic", 0, 1.5);
  if (!boxFirst) floor();
  const id = box();
  if (boxFirst) floor();
  for (let frame = 0; frame < 120; frame += 1) {
    await world.advance(1);
    const [event] = batchOf(world);
    if (event !== undefined) {
      return { boxIsA: event.slotA === entityIndex(id), event };
    }
  }
  return undefined;
}

const SHAPES: readonly Collider[] = [
  { kind: 0, a: 1, b: 1 },
  { kind: 1, a: 1 },
  { kind: 2, a: 0.6, b: 0.4 },
];
const KINDS = [
  [DYNAMIC, DYNAMIC],
  [DYNAMIC, FIXED],
  [FIXED, DYNAMIC],
  [KINEMATIC, DYNAMIC],
  [DYNAMIC, KINEMATIC],
] as const;
/** Where the second body is, from the first one: each overlaps by 0.1 or more. */
const SIDES = [
  [0, 1.9],
  [0, -1.9],
  [1.1, 0],
  [-1.1, 0],
] as const;

interface Pair {
  readonly first: number;
  readonly second: number;
  /** From the centre of the first body to the centre of the second. */
  readonly offset: readonly [number, number];
}

/** Every shape, kind, side and creation order, without and with a reused collider slot. */
function buildPairs(world: World): Pair[] {
  const pairs: Pair[] = [];
  const body = (kind: number, shape: Collider, x: number, y: number): number => {
    const made: Body = { slot: world.slot(), kind, pose: [x, y], colliders: [shape] };
    world.build([made]);
    return made.slot;
  };
  for (const s1 of SHAPES)
    for (const s2 of SHAPES)
      for (const [k1, k2] of KINDS)
        for (const [dx, dy] of SIDES)
          for (const swapped of [false, true])
            for (const reuse of [false, true]) {
              const x = (pairs.length % 40) * 10;
              const y = Math.floor(pairs.length / 40) * 10;
              const temp = reuse ? body(FIXED, s1, x, y - 1000) : undefined;
              const one = { kind: k1, shape: s1, x, y };
              const two = { kind: k2, shape: s2, x: x + dx, y: y + dy };
              const [p, q] = swapped ? [two, one] : [one, two];
              const first = body(p.kind, p.shape, p.x, p.y);
              // The second body takes the collider slot the temporary one leaves.
              if (temp !== undefined) world.wasm.physics_remove_rigid_body(temp);
              const second = body(q.kind, q.shape, q.x, q.y);
              pairs.push({ first, second, offset: [q.x - p.x, q.y - p.y] });
            }
  return pairs;
}

describe("the normal of a 2D collision event", () => {
  it("a landing box reads a vertical normal signed from A to B", async () => {
    const sides = new Set<boolean>();
    for (const boxFirst of [true, false]) {
      const landed = await land(boxFirst);
      const boxIsA = landed?.boxIsA ?? false;
      sides.add(boxIsA);
      const normal = landed?.event.normal;
      expect(Math.abs(normal?.x ?? Number.NaN)).toBeLessThan(0.01);
      expect(normal?.y).toBeCloseTo(boxIsA ? -1 : 1, 2);
    }
    expect(sides.size).toBe(2);
  });

  it("the normal goes from A to B in both creation orders", async () => {
    const world = await openWorld(0, { maxEntities: 2048 });
    const pairs = buildPairs(world);
    await world.advance(1);
    const byFirst = new Map(pairs.map((pair) => [pair.first, pair]));
    const bySecond = new Map(pairs.map((pair) => [pair.second, pair]));
    let good = 0;
    let firstIsA = 0;
    const started = batchOf(world).filter((event) => event.started);
    for (const { slotA, slotB, normal } of started) {
      const forward = byFirst.get(slotA);
      const pair = forward ?? bySecond.get(slotA);
      if (pair === undefined || (forward ? pair.second : pair.first) !== slotB) continue;
      if (forward !== undefined) firstIsA += 1;
      const sign = forward !== undefined ? 1 : -1;
      const { x, y } = normal ?? { x: Number.NaN, y: Number.NaN };
      const dot = sign * (pair.offset[0] * x + pair.offset[1] * y);
      if (dot > 0 && Math.abs(Math.hypot(x, y) - 1) < 1e-3) good += 1;
    }
    expect(pairs.length).toBeGreaterThanOrEqual(100);
    console.log(`A was created first in ${firstIsA} of ${started.length} events`);
    expect({ good, events: started.length }).toEqual({ good: pairs.length, events: pairs.length });
    expect(firstIsA).toBeGreaterThan(0);
    expect(firstIsA).toBeLessThan(pairs.length);
  });

  it("sensor and ended events read a zero normal", async () => {
    const world = await openWorld(0);
    const physics = world.engine.inject("physics2d");
    const zero = { x: 0, y: 0, z: 0 };
    const step = async () => {
      await world.advance(1);
      return batchOf(world).map((event) => ({
        started: event.started,
        normal: { ...event.normal },
      }));
    };
    add(world, "fixed", 0, 0);
    const mover = add(world, "dynamic", 0, 0.9);
    const [solid] = await step();
    expect(Math.abs(solid?.normal.y ?? Number.NaN)).toBeCloseTo(1, 3);
    // The ended event takes index 0 of the buffer, where the started one was.
    physics.teleportBody(mover, 0, 50);
    expect(await step()).toEqual([{ started: false, normal: zero }]);

    add(world, "fixed", 10, 0);
    add(world, "dynamic", 10, 0.9);
    expect((await step())[0]?.normal).not.toEqual(zero);
    add(world, "fixed", 20, 0, { isSensor: true });
    add(world, "dynamic", 20, 0.9);
    expect(await step()).toEqual([{ started: true, normal: zero }]);
  });

  it("two events of one step read right at the Rust stride", async () => {
    const world = await openWorld(0);
    const [a, b, c, d] = [
      add(world, "fixed", 0, 0, { colliderId: 11 }),
      add(world, "dynamic", 0, 0.9, { colliderId: 12 }),
      add(world, "fixed", 10, 0, { colliderId: 13 }),
      add(world, "dynamic", 10.9, 0, { colliderId: 14 }),
    ].map(entityIndex);
    await world.advance(1);
    const seen = batchOf(world)
      .map((event) => {
        const sides = [
          [event.slotA, event.aColliderId],
          [event.slotB, event.bColliderId],
        ];
        sides.sort(([one], [two]) => Number(one) - Number(two));
        return { sides, normal: toHigherSlot(event) };
      })
      .sort((one, two) => Number(one.sides[0]?.[0]) - Number(two.sides[0]?.[0]));
    expect(seen).toEqual([
      {
        sides: [
          [a, 11],
          [b, 12],
        ],
        normal: [0, 1],
      },
      {
        sides: [
          [c, 13],
          [d, 14],
        ],
        normal: [1, 0],
      },
    ]);
  });
});
