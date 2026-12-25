/**
 * `usePolygonCollider` and `usePolylineCollider` on the real WASM, through `defineActor`, at one
 * world unit per metre.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import "../../src/augment";
import * as physics2d from "../../src/index";
import type { CollisionContact } from "../../src/types/index";
import { disposeWorlds, openEngine } from "../support/build-world";

afterEach(disposeWorlds);

type At = readonly [number, number];
type Point = { readonly x: number; readonly y: number };

/** A real physics2d world at one world unit per metre. Its contacts are kept. */
async function openWorld(maxEntities = 64) {
  // Read through the namespace: without the composables a case fails here, not on the import.
  expect([typeof physics2d.usePolygonCollider, typeof physics2d.usePolylineCollider]).toEqual([
    "function",
    "function",
  ]);
  const { handle } = await openEngine(maxEntities);
  const { engine } = handle;
  const gravity = { x: 0, y: -10 };
  await engine.use(physics2d.Physics2DPlugin({ maxEntities, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  const contacts: CollisionContact[] = [];
  engine.hooks.hook("physics:collision", (list) => void contacts.push(...list));
  /** The collider ids of `id` in its contacts with `other`. */
  const idsOf = (id: EntityId, other: EntityId) => [
    ...new Set(
      contacts.flatMap((c) => {
        if (c.entityA === id && c.entityB === other) return [c.aColliderId];
        return c.entityB === id && c.entityA === other ? [c.bColliderId] : [];
      }),
    ),
  ];
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  const x = (id: EntityId) => physics.getPosition(id)?.x ?? Number.NaN;
  const y = (id: EntityId) => physics.getPosition(id)?.y ?? Number.NaN;
  /** A dynamic ball of radius 0.5 made by the service. */
  const ball = ([atX, atY]: At) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "dynamic", atX, atY, { fixedRotation: false });
    physics.addBallCollider(id, 0.5);
    return id;
  };
  /** A dynamic box of half size 0.25 made by the service, moving at `vx`. */
  const crate = ([atX, atY]: At, vx = 0, friction = 0.5) => {
    const id = engine.createEntity();
    const initialVelocity = { vx, vy: 0 };
    physics.addRigidBody(id, "dynamic", atX, atY, { fixedRotation: true, initialVelocity });
    physics.addBoxCollider(id, 0.25, 0.25, { friction });
    return id;
  };
  /** Spawns an actor whose factory is `setup`, its node at `at`. */
  const spawn = async (setup: () => void, at: At = [0, 0]) => {
    const def = defineActor(definePrefab([]), () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn({ at: [at[0], at[1]] }));
  };
  return { engine, physics, idsOf, advance, x, y, ball, crate, spawn };
}

/** 100 points one unit apart, from x = -49.5 to x = 49.5, `rise` high in the middle. */
const span = (rise: number): Point[] =>
  Array.from({ length: 100 }, (_, i) => ({
    x: i - 49.5,
    y: rise * Math.sin((Math.PI * i) / 99),
  }));

/** The height of the line over `points` at `at`. */
function heightAt(points: readonly Point[], at: number): number {
  const i = Math.min(points.length - 2, Math.max(0, Math.floor(at + 49.5)));
  const [from = 0, to = 0] = [points[i]?.y, points[i + 1]?.y];
  return from + (to - from) * (at + 49.5 - i);
}

describe("2D point colliders", () => {
  it("a ball rolls down a triangle", async () => {
    for (const side of [1, -1]) {
      const world = await openWorld();
      // From height 0 at x = -5 * side to height 4 at x = 5 * side.
      const points = [
        { x: -5, y: 0 },
        { x: 5, y: 0 },
        { x: 5 * side, y: 4 },
      ];
      // One side counter-clockwise, the other clockwise.
      if (side === -1) points.reverse();
      await world.spawn(() => void physics2d.usePolygonCollider({ points }));
      // On the middle of the slope, which is 2 high.
      const id = world.ball([0, 2.54]);
      await world.advance(60);
      const { x = 0, y = 0, rotation = 0 } = world.physics.getPosition(id) ?? {};
      // Downhill, turning as it goes, and still its radius away from the slope.
      expect(x * side).toBeLessThan(-0.8);
      expect(rotation * side).toBeGreaterThan(1);
      expect((y - 0.4 * (x * side + 5)) / Math.hypot(1, 0.4)).toBeCloseTo(0.5, 1);
    }
  });

  it("100 polyline points hold a box at each joint", async () => {
    // A shallow bowl: 99 segments.
    const points = span(-2);
    const world = await openWorld(128);
    await world.spawn(() => void physics2d.usePolylineCollider({ points }));
    const joints = points.slice(1, -1);
    const boxes = joints.map(({ x, y }) => world.crate([x, y + 1]));
    await world.advance(120);
    const off = boxes.filter((id, i) => {
      const joint = joints[i];
      const gap = world.y(id) - (joint?.y ?? Number.NaN);
      return !(Math.abs(world.x(id) - (joint?.x ?? Number.NaN)) < 0.2 && gap > 0.2 && gap < 0.35);
    });
    expect([boxes.length, off]).toEqual([98, []]);
  });

  it("a box slides over a polyline at speed", async () => {
    // Flat, then over an arch 2 high.
    for (const rise of [0, 2]) {
      const points = span(rise);
      const world = await openWorld();
      await world.spawn(() => void physics2d.usePolylineCollider({ points, friction: 0 }));
      const runner = world.crate([-49, heightAt(points, -49) + 0.25], 12, 0);
      const off: At[] = [];
      for (let frame = 0; frame < 700 && world.x(runner) < 49; frame += 1) {
        await world.advance(1);
        const at = world.x(runner);
        const gap = world.y(runner) - heightAt(points, at);
        if (!(gap > 0.2 && gap < 0.35)) off.push([at, gap]);
      }
      // Past the last joint, on the line all the way, and no joint took its speed.
      expect(off, `rise ${rise}`).toEqual([]);
      expect(world.x(runner), `rise ${rise}`).toBeGreaterThan(49);
      expect(world.physics.getLinearVelocity(runner)?.x, `rise ${rise}`).toBeGreaterThan(11.5);
    }
  });

  it("bad points fail the spawn with their rule", async () => {
    const few = "a polygon needs 3 points or more, a polyline 2 different ones";
    const line = "the points of a polygon must not all be on one line";
    const dent = "a polygon must be convex and turn once: no dent, no crossing";
    const a = { x: 0, y: 0 };
    const b = { x: 1, y: 0 };
    const straight = [a, b, { x: 2, y: 0 }];
    const concave = [a, { x: 2, y: 0 }, { x: 0.5, y: 0.5 }, { x: 0, y: 2 }];

    const world = await openWorld();
    const polygon = (points: Point[]) => () => void physics2d.usePolygonCollider({ points });
    const polyline = (points: Point[]) => () => void physics2d.usePolylineCollider({ points });
    const bad: [why: string, setup: () => void][] = [
      [few, polygon([])],
      [few, polygon([a])],
      [few, polygon([a, b])],
      [line, polygon(straight)],
      [dent, polygon(concave)],
      [few, polyline([])],
      [few, polyline([a])],
      [few, polyline([a, a, a])],
    ];
    const outcomes: unknown[] = [];
    for (const [, setup] of bad) {
      outcomes.push(
        await world.spawn(setup).then(
          () => "built",
          (error: unknown) => error,
        ),
      );
    }
    expect(outcomes).toMatchObject(
      bad.map(([why]) => ({
        code: "PHYSICS2D:INVALID_BODY_RECORD",
        message: expect.stringContaining(why),
      })),
    );

    // 3 points, and 2 different ones, build: a ball rests on each.
    await world.spawn(
      polygon([
        { x: -2, y: 0 },
        { x: 2, y: 0 },
        { x: 0, y: -2 },
      ]),
    );
    await world.spawn(
      polyline([
        { x: -2, y: 0 },
        { x: 2, y: 0 },
      ]),
      [10, 0],
    );
    const balls = [world.ball([0, 3]), world.ball([10, 3])];
    await world.advance(90);
    expect(balls.map((id) => Math.round(world.y(id) * 10) / 10)).toEqual([0.5, 0.5]);
  });

  it("a sensor over points reports and holds nothing", async () => {
    const world = await openWorld();
    const square = [
      { x: -1, y: -0.5 },
      { x: 1, y: -0.5 },
      { x: 1, y: 0.5 },
      { x: -1, y: 0.5 },
    ];
    const top = [
      { x: -1, y: 0 },
      { x: 1, y: 0 },
    ];
    const flags: [id: number, isSensor: boolean][] = [];
    const zone = await world.spawn(() => {
      for (const { colliderId, isSensor } of [
        physics2d.usePolygonCollider({ points: square, sensor: true, offsetX: -5, offsetY: 3 }),
        physics2d.usePolylineCollider({ points: top, sensor: true, offsetX: 5, offsetY: 3 }),
      ]) {
        flags.push([colliderId, isSensor]);
      }
    });
    // Each ball falls through the place the offsets give to one of the two.
    const balls = [world.ball([-5, 6]), world.ball([5, 6])];
    await world.advance(90);
    expect(flags).toEqual([
      [0, true],
      [1, true],
    ]);
    expect(balls.map((ball) => world.idsOf(zone, ball))).toEqual([[0], [1]]);
    expect(balls.map((ball) => world.y(ball) < -2)).toEqual([true, true]);
  });
});
