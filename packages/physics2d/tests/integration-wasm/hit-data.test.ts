/**
 * The hit of a started 2D contact: side, normal, point and velocity. Real WASM, 60 Hz.
 * With a negative gravity.y, top is +y. Without gravity, top is -y.
 */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex, type EntityId } from "@gwenjs/schema";

import "../../src/augment";
import * as names from "../../src/plugin/wasm-export-names";
import {
  PHYSICS2D_WASM_EVENT_STRIDE,
  type CollisionEvent,
  type InternalCollisionEvent,
} from "../../src/types/index";
import { disposeWorlds, openWorld, type World } from "../support/build-world";

afterEach(disposeWorlds);

/** Top, bottom, left, right: as `hit.side` numbers them. */
const [TOP, BOTTOM, LEFT, RIGHT] = [1, 2, 3, 4];
const ZERO_HIT = {
  side: 0,
  otherSide: 0,
  normalX: 0,
  normalY: 0,
  normalZ: 0,
  pointX: 0,
  pointY: 0,
  pointZ: 0,
  velocityX: 0,
  velocityY: 0,
  velocityZ: 0,
};

/** Without the record of 44 bytes there is no hit to read. */
const record = () => expect(PHYSICS2D_WASM_EVENT_STRIDE).toBe(44);

const isSlotted = (event: CollisionEvent): event is CollisionEvent & InternalCollisionEvent =>
  "slotA" in event;

/** The events of the last step, copied out of the pool of the plugin. */
const batchOf = (world: World): InternalCollisionEvent[] =>
  world.engine
    .inject("physics2d")
    .getCollisionEventsBatch()
    .events.filter(isSlotted)
    .map((event) => ({
      ...event,
      normal: event.normal && { ...event.normal },
      hit: event.hit && { ...event.hit },
    }));

interface BodyOf {
  readonly hw?: number;
  readonly hh?: number;
  readonly isSensor?: boolean;
  readonly vx?: number;
  readonly vy?: number;
  readonly ccdEnabled?: boolean;
}

/** A body with one box collider, through the public API. */
function add(
  world: World,
  kind: "fixed" | "dynamic" | "kinematic",
  x: number,
  y: number,
  { hw = 0.5, hh = 0.5, isSensor = false, vx = 0, vy = 0, ccdEnabled }: BodyOf = {},
): EntityId {
  const physics = world.engine.inject("physics2d");
  const id = world.engine.createEntity();
  physics.addRigidBody(id, kind, x, y, {
    initialVelocity: { vx, vy },
    ...(ccdEnabled === undefined ? {} : { ccdEnabled }),
  });
  physics.addBoxCollider(id, hw, hh, { isSensor });
  return id;
}

/** The started event of `one` and `two` in `events`, seen from `one`: my side, the side of the
 * other, the normal toward it, its velocity minus mine, and the point. */
function seen(events: readonly InternalCollisionEvent[], one: EntityId, two: EntityId) {
  const [me, other] = [entityIndex(one), entityIndex(two)];
  const event = events.find(
    (e) => e.started && [e.slotA, e.slotB].includes(me) && [e.slotA, e.slotB].includes(other),
  );
  const hit = event?.hit;
  if (event === undefined || hit === undefined) return undefined;
  const mine = event.slotA === me;
  const sign = mine ? 1 : -1;
  // `+ 0`: a mirrored zero is 0, not -0.
  return {
    side: mine ? hit.side : hit.otherSide,
    theirs: mine ? hit.otherSide : hit.side,
    normal: [hit.normalX * sign + 0, hit.normalY * sign + 0],
    velocity: [hit.velocityX * sign + 0, hit.velocityY * sign + 0],
    point: [hit.pointX, hit.pointY],
    publicNormal: event.normal,
  };
}

/** Steps until `one` and `two` start to touch, at most `frames` times. */
async function meeting(
  world: World,
  one: EntityId,
  two: EntityId,
  frames = 120,
  before: () => void = () => undefined,
) {
  for (let frame = 0; frame < frames; frame += 1) {
    before();
    await world.advance(1);
    const found = seen(batchOf(world), one, two);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** `value` is in `[min, max]`. */
function between(value: number | undefined, min: number, max: number): void {
  expect(value).toBeGreaterThanOrEqual(min);
  expect(value).toBeLessThanOrEqual(max);
}

describe("the hit of a 2D contact", () => {
  it("a landing box reports side, point and velocity to each", async () => {
    record();
    for (const boxFirst of [true, false]) {
      const world = await openWorld();
      const floorAt = () => add(world, "fixed", 0, -0.5, { hw: 10 });
      const boxAt = () => add(world, "dynamic", 0, 1.5);
      const early = boxFirst ? boxAt() : undefined;
      const floor = floorAt();
      const box = early ?? boxAt();
      const hit = await meeting(world, box, floor);
      expect([hit?.side, hit?.theirs]).toEqual([BOTTOM, TOP]);
      expect(hit?.normal[0]).toBeCloseTo(0, 2);
      expect(hit?.normal[1]).toBeCloseTo(-1, 2);
      expect(hit?.publicNormal?.y).toBeCloseTo(boxFirst ? -1 : 1, 2);
      between(hit?.point[0], -0.5, 0.5);
      expect(hit?.point[1]).toBeCloseTo(0, 1);
      // The floor minus the box: upward, near the 4.4 of a fall of 1.
      expect(hit?.velocity[0]).toBeCloseTo(0, 2);
      between(hit?.velocity[1], 3, 5);
    }
  });

  it("a sensor pair reports a side and a point, in a long thin box too", async () => {
    record();
    const world = await openWorld(0);
    const square = { hw: 0.5, hh: 0.5 };
    const small = { hw: 0.1, hh: 0.05 };
    const long = { hw: 5, hh: 0.1 };
    const cases = [
      { zone: square, target: square, at: [0.8, 0.1], vy: 0, side: RIGHT, theirs: LEFT },
      { zone: square, target: square, at: [0.1, -0.8], vy: 0, side: TOP, theirs: BOTTOM },
      // The shortest way out would call these two under or over the long box.
      { zone: long, target: small, at: [2, 0.01], vy: 0, side: RIGHT, theirs: LEFT },
      { zone: long, target: small, at: [-2, 0.01], vy: 0, side: LEFT, theirs: RIGHT },
      // Level middles: the side the target comes from, then top.
      { zone: square, target: square, at: [0, 0], vy: 3, side: TOP, theirs: BOTTOM },
      { zone: square, target: square, at: [0, 0], vy: -3, side: BOTTOM, theirs: TOP },
      { zone: square, target: square, at: [0, 0], vy: 0, side: TOP, theirs: BOTTOM },
    ] as const;
    const toward = { [TOP]: [0, -1], [BOTTOM]: [0, 1], [LEFT]: [-1, 0], [RIGHT]: [1, 0] };
    const made = cases.map((one, index) => {
      const x = index * 20;
      const zone = add(world, "fixed", x, 0, { ...one.zone, isSensor: true });
      const [dx, dy] = one.at;
      const target = add(world, "dynamic", x + dx, dy, { ...one.target, vy: one.vy });
      return { ...one, x, ids: [zone, target] as const };
    });
    await world.advance(1);
    const events = batchOf(world);
    for (const { x, zone, target, at, side, theirs, ids } of made) {
      const hit = seen(events, ...ids);
      expect([hit?.side, hit?.theirs], `${at}`).toEqual([side, theirs]);
      expect(hit?.normal, `${at}`).toEqual(toward[side]);
      const [px, py] = hit?.point ?? [];
      const slack = 1e-4;
      between(px, x - zone.hw - slack, x + zone.hw + slack);
      between(px, x + at[0] - target.hw - slack, x + at[0] + target.hw + slack);
      between(py, -zone.hh - slack, zone.hh + slack);
      between(py, at[1] - target.hh - slack, at[1] + target.hh + slack);
    }
  });

  it("a body that crosses a sensor in one step reports a side and a point", async () => {
    record();
    const world = await openWorld(0);
    const zone = add(world, "fixed", 0, 0, { hw: 0.05, hh: 2, isSensor: true });
    const bullet = add(world, "dynamic", -2, 0, { hw: 0.1, hh: 0.1, vx: 240, ccdEnabled: true });
    const hit = await meeting(world, zone, bullet, 4);
    expect([hit?.side, hit?.theirs]).toEqual([LEFT, RIGHT]);
    expect(hit?.normal).toEqual([-1, 0]);
    // Between the two boxes, which do not overlap: where the bullet came from.
    between(hit?.point[0], -2, -0.05);
    expect(hit?.point[1]).toBeCloseTo(0, 2);
    expect(hit?.velocity[0]).toBeCloseTo(240, 0);
    expect(world.state(entityIndex(bullet))?.[0]).toBeGreaterThan(0.05);
  });

  it("top follows the sign of gravity", async () => {
    record();
    for (const [gravity, above] of [
      [-9.81, TOP],
      [9.81, BOTTOM],
      [0, BOTTOM],
    ] as const) {
      const world = await openWorld(gravity);
      const below = above === TOP ? BOTTOM : TOP;
      // A sensor pair and a solid one, each with the second body toward +y.
      const zone = add(world, "fixed", 0, 0, { isSensor: true });
      const over = add(world, "dynamic", 0.1, 0.8);
      const floor = add(world, "fixed", 10, 0);
      const box = add(world, "dynamic", 10, 0.95);
      await world.advance(1);
      const events = batchOf(world);
      for (const ids of [
        [zone, over],
        [floor, box],
      ] as const) {
        const hit = seen(events, ...ids);
        expect([hit?.side, hit?.theirs], `gravity ${gravity}`).toEqual([above, below]);
      }
    }
  });

  it("a moving kinematic body and a bullet report a velocity", async () => {
    record();
    const world = await openWorld(0);
    const physics = world.engine.inject("physics2d");
    // Into a sensor and into a solid, 0.2 a frame: 12 units a second.
    const zone = add(world, "fixed", 0, 0, { isSensor: true });
    const into = add(world, "kinematic", -2, 0);
    const box = add(world, "dynamic", 0, 10);
    const pusher = add(world, "kinematic", -2, 10);
    let x = -2;
    const drive = () => {
      x += 0.2;
      physics.setKinematicPosition(into, x, 0);
      physics.setKinematicPosition(pusher, x, 10);
    };
    let sensed;
    let struck;
    for (let frame = 0; frame < 20 && (sensed === undefined || struck === undefined); frame += 1) {
      drive();
      await world.advance(1);
      const events = batchOf(world);
      sensed ??= seen(events, zone, into);
      struck ??= seen(events, box, pusher);
    }
    for (const hit of [sensed, struck]) {
      expect(hit?.side).toBe(LEFT);
      expect(hit?.velocity[0]).toBeCloseTo(12, 1);
      expect(hit?.velocity[1]).toBeCloseTo(0, 2);
    }
    const wall = add(world, "fixed", 0, 20, { hw: 0.05, hh: 2 });
    const bullet = add(world, "dynamic", -2, 20, { hw: 0.1, hh: 0.1, vx: 240, ccdEnabled: true });
    const shot = await meeting(world, wall, bullet, 4);
    expect(shot?.side).toBe(LEFT);
    expect(shot?.velocity[0]).toBeCloseTo(240, 0);
  });

  it("ended and removed pairs read a hit of zeros", async () => {
    record();
    const world = await openWorld(0);
    const physics = world.engine.inject("physics2d");
    add(world, "fixed", 0, 0);
    const solid = add(world, "dynamic", 0, 0.9, { vy: -1 });
    add(world, "fixed", 10, 0, { isSensor: true });
    const sensor = add(world, "dynamic", 10, 0.9, { vy: -1 });
    add(world, "fixed", 20, 0);
    const removed = add(world, "dynamic", 20, 0.9, { vy: -1 });
    await world.advance(1);
    const started = batchOf(world);
    expect(started.map((event) => [event.started, event.hit?.side !== 0])).toEqual([
      [true, true],
      [true, true],
      [true, true],
    ]);
    // The ended events take the places of the started ones, and their pool entries.
    physics.teleportBody(solid, 0, 50);
    physics.teleportBody(sensor, 10, 50);
    physics.removeBody(removed);
    await world.advance(1);
    const ended = batchOf(world);
    expect(ended.map((event) => event.started)).toEqual([false, false, false]);
    expect(ended.map((event) => event.hit)).toEqual([ZERO_HIT, ZERO_HIT, ZERO_HIT]);
    expect(ended.map((event) => event.normal)).toEqual(Array(3).fill({ x: 0, y: 0, z: 0 }));
  });

  it("a sensor pair keeps a zero public normal", async () => {
    record();
    const world = await openWorld(0);
    const zone = add(world, "fixed", 0, 0, { isSensor: true });
    const inside = add(world, "dynamic", 0.8, 0);
    const wall = add(world, "fixed", 10, 0);
    const box = add(world, "dynamic", 10.9, 0);
    await world.advance(1);
    const events = batchOf(world);
    const sensed = seen(events, zone, inside);
    expect(sensed?.publicNormal).toEqual({ x: 0, y: 0, z: 0 });
    expect(sensed?.normal).toEqual([1, 0]);
    // A solid pair gives the same normal twice.
    const solid = seen(events, wall, box);
    expect(Math.abs(solid?.publicNormal?.x ?? 0)).toBeCloseTo(1, 3);
    expect(solid?.normal[0]).toBeCloseTo(1, 3);
  });

  it("level middles follow the larger velocity", async () => {
    // The choice by velocity comes with the exports of one live collider, which the base lacks.
    expect(Object.keys(names)).toContain("PHYSICS2D_FIT_EXPORTS");
    const world = await openWorld(0);
    const cases = [
      { vx: 3, vy: 0, side: LEFT, theirs: RIGHT },
      { vx: -3, vy: 0, side: RIGHT, theirs: LEFT },
      { vx: 4, vy: 3, side: LEFT, theirs: RIGHT },
      // A tie: the vertical axis.
      { vx: 3, vy: 3, side: TOP, theirs: BOTTOM },
    ] as const;
    const made = cases.map((one, index) => {
      const zone = add(world, "fixed", index * 20, 0, { isSensor: true });
      const target = add(world, "dynamic", index * 20, 0, { vx: one.vx, vy: one.vy });
      return { ...one, ids: [zone, target] as const };
    });
    await world.advance(1);
    const events = batchOf(world);
    for (const { vx, vy, side, theirs, ids } of made) {
      const hit = seen(events, ...ids);
      expect([hit?.side, hit?.theirs], `velocity ${vx}, ${vy}`).toEqual([side, theirs]);
    }
  });

  it("two engines keep their own hits", async () => {
    record();
    const one = await openWorld(0);
    const two = await openWorld(0);
    const [zone, right] = [
      add(one, "fixed", 0, 0, { isSensor: true }),
      add(one, "dynamic", 0.8, 0, { vx: 1 }),
    ];
    const [other, left] = [
      add(two, "fixed", 0, 0, { isSensor: true }),
      add(two, "dynamic", -0.8, 0, { vx: -2 }),
    ];
    await one.advance(1);
    await two.advance(1);
    const first = seen(batchOf(one), zone, right);
    const second = seen(batchOf(two), other, left);
    expect([first?.side, first?.velocity[0]]).toEqual([RIGHT, 1]);
    expect([second?.side, second?.velocity[0]]).toEqual([LEFT, -2]);
    // The buffer of the first one is its own after the step and the read of the second.
    expect(seen(batchOf(one), zone, right)).toEqual(first);
  });
});
