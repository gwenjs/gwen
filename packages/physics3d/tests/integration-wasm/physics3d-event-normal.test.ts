/** The normal of a 3D collision event: world space, unit length, from A to B. Real WASM, 60 Hz. */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex } from "@gwenjs/schema";

import "../../src/augment";
import { disposeWorlds, openWorld, type World } from "../support/build-world";
import type { Body, Collider } from "../support/body-record";

afterEach(disposeWorlds);

const FIXED = 0;
const DYNAMIC = 1;
const KINEMATIC = 2;
const BOX = { type: "box" as const, halfX: 0.5, halfY: 0.5, halfZ: 0.5 };

/** A body with one box, through the public API. */
function add(
  world: World,
  kind: "fixed" | "dynamic",
  x: number,
  y: number,
  opts: { colliderId?: number; isSensor?: boolean } = {},
) {
  const id = world.engine.createEntity();
  world.engine.inject("physics3d").createBody(id, {
    kind,
    initialPosition: { x, y, z: 0 },
    colliders: [{ shape: BOX, ...opts }],
  });
  return id;
}

/** A box falls on a floor. Whether the box is A, and the first event of the landing. */
async function land(boxFirst: boolean) {
  const world = await openWorld();
  const box = world.slot();
  const colliders = [{ a: 0.5, b: 0.5, c: 0.5 }];
  const drop = () => world.build([{ slot: box, pose: [0, 1.5, 0], colliders }]);
  if (boxFirst) drop();
  world.floor();
  if (!boxFirst) drop();
  for (let frame = 0; frame < 120; frame += 1) {
    const [event] = world.step(1);
    if (event !== undefined) return { boxIsA: event.slotA === box, event };
  }
  return undefined;
}

const SHAPES: readonly Collider[] = [
  { kind: 0, a: 0.6, b: 0.6, c: 0.6 },
  { kind: 1, a: 0.6 },
  { kind: 2, a: 0.6, b: 0.3 },
];
const KINDS = [
  [DYNAMIC, DYNAMIC],
  [DYNAMIC, FIXED],
  [FIXED, DYNAMIC],
  [KINEMATIC, DYNAMIC],
  [DYNAMIC, KINEMATIC],
] as const;
type Point = readonly [number, number, number];
/** Where the second body is, from the first one: each overlaps by 0.1 or more. */
const SIDES: readonly Point[] = [
  [0, 1.1, 0],
  [0, -1.1, 0],
  [1.1, 0, 0],
  [-1.1, 0, 0],
  [0, 0, 1.1],
  [0, 0, -1.1],
];

interface Pair {
  readonly first: number;
  readonly second: number;
  /** From the centre of the first body to the centre of the second. */
  readonly offset: Point;
}

type Placed = Omit<Body, "slot"> & { readonly pose: Point };

/** Every shape, kind, side and creation order, one in three with a reused collider slot. */
function buildPairs(world: World): Pair[] {
  const pairs: Pair[] = [];
  const body = (placed: Placed): number => {
    const slot = world.slot();
    world.build([{ slot, ...placed }]);
    return slot;
  };
  const pair = (p: Placed, q: Placed, reuse: boolean) => {
    const [x, y, z] = p.pose;
    const colliders = p.colliders ?? [];
    const temp = reuse ? body({ kind: FIXED, pose: [x, y - 1000, z], colliders }) : undefined;
    const first = body(p);
    // The second body takes the collider slot the temporary one leaves.
    if (temp !== undefined) world.wasm.physics3d_remove_body(temp);
    const second = body(q);
    const offset: Point = [q.pose[0] - x, q.pose[1] - y, q.pose[2] - z];
    pairs.push({ first, second, offset });
  };
  for (const s1 of SHAPES)
    for (const s2 of SHAPES)
      for (const [k1, k2] of KINDS)
        for (const [dx, dy, dz] of SIDES)
          for (const swapped of [false, true]) {
            const x = (pairs.length % 32) * 10;
            const z = Math.floor(pairs.length / 32) * 10;
            const one: Placed = { kind: k1, pose: [x, 0, z], colliders: [s1] };
            const two: Placed = { kind: k2, pose: [x + dx, dy, z + dz], colliders: [s2] };
            pair(swapped ? two : one, swapped ? one : two, pairs.length % 3 === 0);
          }
  // A long box turned 90 degrees about z: its local frame is not the world one.
  const half = Math.SQRT1_2;
  for (const swapped of [false, true]) {
    const x = swapped ? 10 : 0;
    const colliders = [{ a: 2, b: 0.5, c: 0.5 }];
    const turned: Placed = {
      kind: DYNAMIC,
      pose: [x, 0, -20],
      rotation: [0, 0, half, half],
      colliders,
    };
    const ball: Placed = { kind: DYNAMIC, pose: [x, 2.4, -20], colliders: [{ kind: 1, a: 0.5 }] };
    pair(swapped ? ball : turned, swapped ? turned : ball, false);
  }
  return pairs;
}

/** A flat grid of 32 triangles around the origin, in the XZ plane. */
function gridShape() {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let z = -2; z <= 2; z += 1) for (let x = -2; x <= 2; x += 1) vertices.push(x, 0, z);
  for (let row = 0; row < 4; row += 1)
    for (let column = 0; column < 4; column += 1) {
      const at = row * 5 + column;
      indices.push(at, at + 5, at + 1, at + 1, at + 5, at + 6);
    }
  return {
    type: "mesh" as const,
    vertices: new Float32Array(vertices),
    indices: new Uint32Array(indices),
  };
}

/** A ball resting on a mesh or on the second box of a compound body, at the first step. */
async function rest(target: "mesh" | "compound", ballFirst: boolean) {
  const world = await openWorld(0);
  const physics = world.engine.inject("physics3d");
  const ground = world.engine.createEntity();
  const ball = world.engine.createEntity();
  const addGround = () => {
    physics.createBody(ground, { kind: "fixed" });
    if (target === "mesh") physics.addCollider(ground, { shape: gridShape() });
    else physics.addCompoundCollider(ground, { shapes: [BOX, { ...BOX, offsetX: 6 }] });
  };
  const at = target === "mesh" ? { x: 0.7, y: 0.45, z: 0.6 } : { x: 6, y: 0.95, z: 0 };
  const addBall = () =>
    physics.createBody(ball, {
      initialPosition: at,
      colliders: [{ shape: { type: "sphere", radius: 0.5 } }],
    });
  if (ballFirst) addBall();
  addGround();
  if (!ballFirst) addBall();
  const events = world.step(1);
  return {
    events: events.length,
    ballIsA: events[0]?.slotA === entityIndex(ball),
    normal: events[0]?.normal,
  };
}

describe("the normal of a 3D collision event", () => {
  it("a landing box reads a vertical normal signed from A to B", async () => {
    const sides = new Set<boolean>();
    for (const boxFirst of [true, false]) {
      const landed = await land(boxFirst);
      const boxIsA = landed?.boxIsA ?? false;
      sides.add(boxIsA);
      const normal = landed?.event.normal;
      expect(Math.abs(normal?.x ?? Number.NaN)).toBeLessThan(0.01);
      expect(Math.abs(normal?.z ?? Number.NaN)).toBeLessThan(0.01);
      expect(normal?.y).toBeCloseTo(boxIsA ? -1 : 1, 2);
    }
    expect(sides.size).toBe(2);
  });

  it("the normal goes from A to B in both creation orders", async () => {
    const world = await openWorld(0, { maxEntities: 2048 });
    const pairs = buildPairs(world);
    const started = world.step(1).filter((event) => event.started);
    const byFirst = new Map(pairs.map((pair) => [pair.first, pair]));
    const bySecond = new Map(pairs.map((pair) => [pair.second, pair]));
    let good = 0;
    let firstIsA = 0;
    for (const { slotA, slotB, normal } of started) {
      const forward = byFirst.get(slotA);
      const pair = forward ?? bySecond.get(slotA);
      if (pair === undefined || (forward ? pair.second : pair.first) !== slotB) continue;
      if (forward !== undefined) firstIsA += 1;
      const sign = forward !== undefined ? 1 : -1;
      const { x, y, z } = normal ?? { x: Number.NaN, y: Number.NaN, z: Number.NaN };
      const dot = sign * (pair.offset[0] * x + pair.offset[1] * y + pair.offset[2] * z);
      if (dot > 0 && Math.abs(Math.hypot(x, y, z) - 1) < 1e-3) good += 1;
    }
    expect(pairs.length).toBeGreaterThanOrEqual(100);
    console.log(`A was created first in ${firstIsA} of ${started.length} events`);
    expect({ good, events: started.length }).toEqual({ good: pairs.length, events: pairs.length });
    expect(firstIsA).toBeGreaterThan(0);
    expect(firstIsA).toBeLessThan(pairs.length);
  });

  it("a ball on a mesh and on a compound body reads a normal from A to B", async () => {
    for (const target of ["mesh", "compound"] as const) {
      const sides = new Set<boolean>();
      for (const ballFirst of [true, false]) {
        const { events, ballIsA, normal } = await rest(target, ballFirst);
        sides.add(ballIsA);
        expect(events).toBe(1);
        // The ball is above: from A to B is down when the ball is A.
        expect(Math.abs(normal?.x ?? Number.NaN)).toBeLessThan(0.01);
        expect(Math.abs(normal?.z ?? Number.NaN)).toBeLessThan(0.01);
        expect(normal?.y).toBeCloseTo(ballIsA ? -1 : 1, 2);
      }
      expect(sides.size).toBe(2);
    }
  });

  it("sensor and ended events read a zero normal", async () => {
    const world = await openWorld(0);
    const physics = world.engine.inject("physics3d");
    const zero = { x: 0, y: 0, z: 0 };
    const step = () =>
      world.step(1).map((event) => ({ started: event.started, normal: { ...event.normal } }));
    add(world, "fixed", 0, 0);
    const mover = add(world, "dynamic", 0, 0.9);
    const [solid] = step();
    expect(Math.abs(solid?.normal.y ?? Number.NaN)).toBeCloseTo(1, 3);
    // The ended event takes index 0 of the buffer, where the started one was.
    physics.setBodyState(mover, { position: { y: 50 } });
    expect(step()).toEqual([{ started: false, normal: zero }]);

    add(world, "fixed", 10, 0);
    add(world, "dynamic", 10, 0.9);
    expect(step()[0]?.normal).not.toEqual(zero);
    add(world, "fixed", 20, 0, { isSensor: true });
    add(world, "dynamic", 20, 0.9);
    expect(step()).toEqual([{ started: true, normal: zero }]);
  });

  it("two events of one step reach the collision hook at the Rust stride", async () => {
    const world = await openWorld(0);
    const seen: (readonly [number, number | undefined])[][] = [];
    world.engine.hooks.hook("physics:collision", (contacts) => {
      for (const contact of contacts) {
        const sides = [
          [entityIndex(contact.entityA), contact.aColliderId] as const,
          [entityIndex(contact.entityB), contact.bColliderId] as const,
        ];
        seen.push(sides.sort(([one], [two]) => one - two));
      }
    });
    const [a, b, c, d] = [
      add(world, "fixed", 0, 0, { colliderId: 11 }),
      add(world, "dynamic", 0, 0.9, { colliderId: 12 }),
      add(world, "fixed", 10, 0, { colliderId: 13 }),
      add(world, "dynamic", 10.9, 0, { colliderId: 14 }),
    ].map(entityIndex);
    await world.handle.advance(1, 1 / 60);
    expect(seen.sort((one, two) => Number(one[0]?.[0]) - Number(two[0]?.[0]))).toEqual([
      [
        [a, 11],
        [b, 12],
      ],
      [
        [c, 13],
        [d, 14],
      ],
    ]);
  });
});
