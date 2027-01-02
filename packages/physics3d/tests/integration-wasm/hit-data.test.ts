/** The hit of a started 3D contact: side, normal, point and velocity. Real WASM, 60 Hz. */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import type { InternalCollisionEvent } from "@gwenjs/physics-core";

import "../../src/augment";
import { EVENT_STRIDE_3D } from "../../src/plugin/constants";
import type { Physics3DColliderShape } from "../../src/types";
import { disposeWorlds, openWorld, type World } from "../support/build-world";

afterEach(disposeWorlds);

/** +Y, -Y, +X, -X, +Z, -Z of a body: as `hit.side` numbers them. Its front is +Z. */
const [TOP, BOTTOM, LEFT, RIGHT, FRONT, BACK] = [1, 2, 3, 4, 5, 6];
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

/** Without the record of 60 bytes there is no hit to read. */
const record = () => expect(EVENT_STRIDE_3D).toBe(60);

type Vec = readonly [number, number, number];
type Turn = readonly [number, number, number, number];
const STILL: Vec = [0, 0, 0];
const NO_TURN: Turn = [0, 0, 0, 1];
/** A quarter turn about +Y: the front looks along world +X. */
const QUARTER: Turn = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
const BACK_QUARTER: Turn = [0, -Math.SQRT1_2, 0, Math.SQRT1_2];
const CUBE: Vec = [0.5, 0.5, 0.5];

/** A turn of `degrees` about +Y. */
const yaw = (degrees: number): Turn => {
  const half = (degrees * Math.PI) / 360;
  return [0, Math.sin(half), 0, Math.cos(half)];
};

interface BodyOf {
  readonly half?: Vec;
  readonly isSensor?: boolean;
  readonly turn?: Turn;
  readonly v?: Vec;
  readonly ccd?: boolean;
  readonly shape?: Physics3DColliderShape;
}

/** A body with one collider, through the public API. */
function add(
  world: World,
  kind: "fixed" | "dynamic" | "kinematic",
  [x, y, z]: Vec,
  { half = CUBE, isSensor = false, turn = NO_TURN, v = STILL, ccd = false, shape }: BodyOf = {},
): EntityId {
  const id = world.engine.createEntity();
  const [halfX, halfY, halfZ] = half;
  world.engine.inject("physics3d").createBody(id, {
    kind,
    initialPosition: { x, y, z },
    initialRotation: { x: turn[0], y: turn[1], z: turn[2], w: turn[3] },
    initialLinearVelocity: { x: v[0], y: v[1], z: v[2] },
    ccdEnabled: ccd,
    colliders: [{ shape: shape ?? { type: "box", halfX, halfY, halfZ }, isSensor }],
  });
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
  const toward = (...of: number[]) => of.map((value) => value * sign + 0);
  return {
    side: mine ? hit.side : hit.otherSide,
    theirs: mine ? hit.otherSide : hit.side,
    normal: toward(hit.normalX, hit.normalY, hit.normalZ),
    velocity: toward(hit.velocityX, hit.velocityY, hit.velocityZ),
    point: [hit.pointX, hit.pointY, hit.pointZ],
    publicNormal: event.normal,
  };
}

/** Steps until `one` and `two` start to touch, at most `frames` times. */
function meeting(world: World, one: EntityId, two: EntityId, frames = 120) {
  for (let frame = 0; frame < frames; frame += 1) {
    const found = seen(world.step(1), one, two);
    if (found !== undefined) return found;
  }
  return undefined;
}

const rounded = (of: readonly number[] | undefined) =>
  of?.map((value) => Math.round(value * 1000) / 1000 + 0);

/** `value` is in `[min, max]`. */
function between(value: number | undefined, min: number, max: number): void {
  expect(value).toBeGreaterThanOrEqual(min);
  expect(value).toBeLessThanOrEqual(max);
}

interface Turned {
  readonly mine: Turn;
  readonly their: Turn;
  readonly at: Vec;
  readonly side: number;
  readonly theirs: number;
}

/** Each case as a sensor pair and as a solid one, in both creation orders. */
async function turnedPairs(cases: readonly Turned[]) {
  record();
  const world = await openWorld(0);
  const made = cases
    .flatMap((one) =>
      [true, false].flatMap((isSensor) =>
        [true, false].map((meFirst) => ({ ...one, isSensor, meFirst })),
      ),
    )
    .map((one, index) => {
      const x = index * 20;
      const [dx, dy, dz] = one.at;
      const meAt = () => add(world, "fixed", [x, 0, 0], { turn: one.mine, isSensor: one.isSensor });
      const early = one.meFirst ? meAt() : undefined;
      const other = add(world, "dynamic", [x + dx, dy, dz], { turn: one.their });
      return { ...one, x, ids: [early ?? meAt(), other] as const };
    });
  const events = world.step(1);
  for (const { x, at, side, theirs, isSensor, ids } of made) {
    const hit = seen(events, ...ids);
    const label = `${isSensor ? "sensor" : "solid"} ${at} ${side}`;
    expect([hit?.side, hit?.theirs], label).toEqual([side, theirs]);
    expect(rounded(hit?.normal), label).toEqual(rounded(at.map((value) => value / 0.9)));
    // Half way: the overlap of 0.1 is around 0.45.
    expect(hit?.point[0], label).toBeCloseTo(x + at[0] / 2, 1);
    expect(hit?.point[1], label).toBeCloseTo(at[1] / 2, 1);
    expect(hit?.point[2], label).toBeCloseTo(at[2] / 2, 1);
  }
}

/** A floor of 10 by 10 with a wall of height 5 on its -x edge: its box is far from its floor. */
function walledFloor(): Physics3DColliderShape {
  const floor = [-5, 0, -5, 5, 0, -5, 5, 0, 5, -5, 0, 5];
  const wall = [-5, 5, -5, -5, 5, 5];
  return {
    type: "mesh",
    vertices: new Float32Array([...floor, ...wall]),
    indices: new Uint32Array([0, 2, 1, 0, 3, 2, 0, 5, 3, 0, 4, 5]),
  };
}

/** Flat but for one corner of height 5: its box is far from its flat part. */
function cornerHill(): Physics3DColliderShape {
  const heights = new Float32Array(25);
  heights[0] = 1;
  return { type: "heightfield", heights, rows: 5, cols: 5, scaleX: 10, scaleY: 5, scaleZ: 10 };
}

describe("the hit of a 3D contact", () => {
  it("a landing box reports bottom, the floor top, a point and a velocity", async () => {
    record();
    for (const boxFirst of [true, false]) {
      const world = await openWorld();
      const floorAt = () => add(world, "fixed", [0, -0.5, 0], { half: [10, 0.5, 10] });
      const boxAt = () => add(world, "dynamic", [0, 1.5, 0]);
      const early = boxFirst ? boxAt() : undefined;
      const floor = floorAt();
      const box = early ?? boxAt();
      const hit = meeting(world, box, floor);
      expect([hit?.side, hit?.theirs]).toEqual([BOTTOM, TOP]);
      expect(rounded(hit?.normal)).toEqual([0, -1, 0]);
      expect(hit?.publicNormal?.y).toBeCloseTo(boxFirst ? -1 : 1, 2);
      between(hit?.point[0], -0.5, 0.5);
      expect(hit?.point[1]).toBeCloseTo(0, 1);
      between(hit?.point[2], -0.5, 0.5);
      // The floor minus the box: upward, near the 4.4 of a fall of 1.
      expect(hit?.velocity[0]).toBeCloseTo(0, 2);
      between(hit?.velocity[1], 3, 5);
      expect(hit?.velocity[2]).toBeCloseTo(0, 2);
    }
  });

  it("sides are in the frame of the body and right is -X at rest", async () => {
    const rest = { mine: NO_TURN, their: NO_TURN };
    await turnedPairs([
      { mine: QUARTER, their: NO_TURN, at: [0.9, 0, 0], side: FRONT, theirs: RIGHT },
      { ...rest, at: [0.9, 0, 0], side: LEFT, theirs: RIGHT },
      { ...rest, at: [-0.9, 0, 0], side: RIGHT, theirs: LEFT },
      { ...rest, at: [0, 0, 0.9], side: FRONT, theirs: BACK },
      { ...rest, at: [0, 0, -0.9], side: BACK, theirs: FRONT },
    ]);
  });

  it("two bodies turned apart report each their own side", async () => {
    await turnedPairs([
      { mine: NO_TURN, their: QUARTER, at: [0.9, 0, 0], side: LEFT, theirs: BACK },
      { mine: QUARTER, their: BACK_QUARTER, at: [0.9, 0, 0], side: FRONT, theirs: FRONT },
    ]);
  });

  it("a sensor pair reports a side and a point, in a long thin box too", async () => {
    record();
    const world = await openWorld(0);
    const long: Vec = [5, 0.2, 0.2];
    const small: Vec = [0.1, 0.05, 0.05];
    const square = { zone: CUBE, target: CUBE, turn: NO_TURN, size: CUBE };
    const thin = { zone: long, target: small, turn: NO_TURN, size: long };
    const cases = [
      { ...square, at: [0.8, 0.1, 0], side: LEFT, theirs: RIGHT, normal: [1, 0, 0] },
      { ...square, at: [0.1, -0.8, 0], side: BOTTOM, theirs: TOP, normal: [0, -1, 0] },
      { ...square, at: [0.1, 0, 0.8], side: FRONT, theirs: BACK, normal: [0, 0, 1] },
      // The shortest way out would call these under or over the long box.
      { ...thin, at: [2, 0.01, 0], side: LEFT, theirs: RIGHT, normal: [1, 0, 0] },
      { ...thin, at: [-2, 0.01, 0], side: RIGHT, theirs: LEFT, normal: [-1, 0, 0] },
      // The long box turned along z: its left looks along -z.
      {
        ...thin,
        turn: QUARTER,
        size: [0.2, 0.2, 5],
        at: [0, 0.01, -2],
        side: LEFT,
        theirs: FRONT,
        normal: [0, 0, -1],
      },
    ] as const;
    const made = cases.map((one, index) => {
      const x = index * 20;
      const zone = add(world, "fixed", [x, 0, 0], {
        half: one.zone,
        turn: one.turn,
        isSensor: true,
      });
      const [dx, dy, dz] = one.at;
      const target = add(world, "dynamic", [x + dx, dy, dz], { half: one.target });
      return { ...one, x, ids: [zone, target] as const };
    });
    // A target of the section of the zone, both turned alike: no face sticks out of the other
    // box, so only the length leads to the target, wherever the pair is.
    const places: readonly Vec[] = [
      [0, 40, 0],
      [16, 40, 0],
      [3.1, 41.3, 2.7],
      [-57.3, 40.7, 113.9],
    ];
    const slabs = [30, 90]
      .flatMap((degrees) => places.map((place) => ({ degrees, place })))
      .map(({ degrees, place }, index) => {
        const [x, y, z] = [place[0], place[1] + index * 20, place[2]];
        const radians = (degrees * Math.PI) / 180;
        const along = [Math.cos(radians), 0, -Math.sin(radians)] as const;
        const turn = yaw(degrees);
        const zone = add(world, "fixed", [x, y, z], { half: long, turn, isSensor: true });
        const target = add(world, "dynamic", [x + 2 * along[0], y, z + 2 * along[2]], {
          half: [0.1, 0.2, 0.2],
          turn,
        });
        const label = `${degrees} deg at ${[x, y, z]}`;
        return { label, normal: rounded(along), ids: [zone, target] as const };
      });
    const events = world.step(1);
    for (const { label, normal, ids } of slabs) {
      const hit = seen(events, ...ids);
      expect([hit?.side, hit?.theirs], label).toEqual([LEFT, RIGHT]);
      expect(rounded(hit?.normal), label).toEqual(normal);
    }
    for (const { x, size, target, at, side, theirs, normal, ids } of made) {
      const hit = seen(events, ...ids);
      expect([hit?.side, hit?.theirs], `${at}`).toEqual([side, theirs]);
      expect(rounded(hit?.normal), `${at}`).toEqual(normal);
      // Between the two boxes.
      const centre = [x, 0, 0];
      for (const axis of [0, 1, 2] as const) {
        const from = (hit?.point[axis] ?? Number.NaN) - (centre[axis] ?? 0);
        between(from, -size[axis] - 1e-4, size[axis] + 1e-4);
        between(from - at[axis], -target[axis] - 1e-4, target[axis] + 1e-4);
      }
    }
  });

  it("a body that crosses a sensor in one step reports a side and a point", async () => {
    record();
    const world = await openWorld(0);
    const zone = add(world, "fixed", [0, 0, 0], { half: [0.05, 2, 2], isSensor: true });
    const bullet = add(world, "dynamic", [-2, 0, 0], {
      half: [0.1, 0.1, 0.1],
      v: [240, 0, 0],
      ccd: true,
    });
    const hit = meeting(world, zone, bullet, 4);
    expect([hit?.side, hit?.theirs]).toEqual([RIGHT, LEFT]);
    expect(rounded(hit?.normal)).toEqual([-1, 0, 0]);
    // Between the two boxes, which do not overlap: where the bullet came from.
    between(hit?.point[0], -2, -0.05);
    expect(hit?.point[1]).toBeCloseTo(0, 2);
    expect(hit?.point[2]).toBeCloseTo(0, 2);
    expect(hit?.velocity[0]).toBeCloseTo(240, 0);
    expect(world.state(entityIndex(bullet))?.[0]).toBeGreaterThan(0.05);
  });

  it("a sensor on a mesh and on a heightfield reports the side of the surface", async () => {
    record();
    for (const shape of [walledFloor(), cornerHill()]) {
      for (const zoneFirst of [true, false]) {
        const world = await openWorld(0);
        const zoneAt = () => add(world, "fixed", [0, 0, 0], { shape, isSensor: true });
        const early = zoneFirst ? zoneAt() : undefined;
        const ball = add(world, "dynamic", [3, 0.4, 3], {
          shape: { type: "sphere", radius: 0.5 },
        });
        const hit = meeting(world, early ?? zoneAt(), ball, 4);
        const label = `${shape.type}, zone first: ${zoneFirst}`;
        // The box around the whole shape would call the ball below it.
        expect([hit?.side, hit?.theirs], label).toEqual([TOP, BOTTOM]);
        expect(rounded(hit?.normal), label).toEqual([0, 1, 0]);
        expect(hit?.point[0], label).toBeCloseTo(3, 1);
        between(hit?.point[1], -0.11, 0.01);
        expect(hit?.point[2], label).toBeCloseTo(3, 1);
      }
    }
  });

  it("gravity does not swap top and bottom", async () => {
    record();
    for (const gravity of [-9.81, 9.81, 0]) {
      const world = await openWorld(gravity);
      // A sensor pair and a solid one, each with the second body toward +y.
      const zone = add(world, "fixed", [0, 0, 0], { isSensor: true });
      const over = add(world, "dynamic", [0.1, 0.8, 0]);
      const floor = add(world, "fixed", [10, 0, 0]);
      const box = add(world, "dynamic", [10, 0.95, 0]);
      const events = world.step(1);
      for (const ids of [
        [zone, over],
        [floor, box],
      ] as const) {
        const hit = seen(events, ...ids);
        expect([hit?.side, hit?.theirs], `gravity ${gravity}`).toEqual([TOP, BOTTOM]);
      }
    }
  });

  it("a moving kinematic body and a bullet report a velocity", async () => {
    record();
    const world = await openWorld(0);
    const physics = world.engine.inject("physics3d");
    // Into a sensor and into a solid, 0.2 a frame: 12 units a second.
    const zone = add(world, "fixed", [0, 0, 0], { isSensor: true });
    const into = add(world, "kinematic", [-2, 0, 0]);
    const box = add(world, "dynamic", [0, 10, 0]);
    const pusher = add(world, "kinematic", [-2, 10, 0]);
    // It overlaps before its first step, and never moves.
    const around = add(world, "fixed", [0, 20, 0], { isSensor: true });
    const inside = add(world, "kinematic", [0.8, 20, 0]);
    let x = -2;
    let sensed;
    let struck;
    let still;
    for (let frame = 0; frame < 20 && (sensed === undefined || struck === undefined); frame += 1) {
      x += 0.2;
      physics.setKinematicPosition(into, { x, y: 0, z: 0 });
      physics.setKinematicPosition(pusher, { x, y: 10, z: 0 });
      const events = world.step(1);
      sensed ??= seen(events, zone, into);
      struck ??= seen(events, box, pusher);
      still ??= seen(events, around, inside);
    }
    for (const hit of [sensed, struck]) {
      expect(hit?.side).toBe(RIGHT);
      expect(hit?.velocity[0]).toBeCloseTo(12, 1);
      expect(hit?.velocity[1]).toBeCloseTo(0, 2);
      expect(hit?.velocity[2]).toBeCloseTo(0, 2);
    }
    expect(still?.velocity).toEqual([0, 0, 0]);
    const wall = add(world, "fixed", [0, 30, 0], { half: [0.05, 2, 2] });
    const bullet = add(world, "dynamic", [-2, 30, 0], {
      half: [0.1, 0.1, 0.1],
      v: [240, 0, 0],
      ccd: true,
    });
    const shot = meeting(world, wall, bullet, 4);
    expect(shot?.side).toBe(RIGHT);
    expect(shot?.velocity[0]).toBeCloseTo(240, 0);
  });

  it("ended and removed pairs read a hit of zeros", async () => {
    record();
    const world = await openWorld(0);
    const physics = world.engine.inject("physics3d");
    add(world, "fixed", [0, 0, 0]);
    const solid = add(world, "dynamic", [0, 0.9, 0], { v: [0, -1, 0] });
    add(world, "fixed", [10, 0, 0], { isSensor: true });
    const sensor = add(world, "dynamic", [10, 0.9, 0], { v: [0, -1, 0] });
    add(world, "fixed", [20, 0, 0]);
    const removed = add(world, "dynamic", [20, 0.9, 0], { v: [0, -1, 0] });
    const started = world.step(1);
    expect(started.map((event) => [event.started, event.hit?.side !== 0])).toEqual([
      [true, true],
      [true, true],
      [true, true],
    ]);
    // The ended events take the places of the started ones in the buffer.
    physics.setBodyState(solid, { position: { y: 50 } });
    physics.setBodyState(sensor, { position: { y: 50 } });
    physics.removeBody(removed);
    const ended = world.step(1);
    expect(ended.map((event) => event.started)).toEqual([false, false, false]);
    expect(ended.map((event) => event.hit)).toEqual([ZERO_HIT, ZERO_HIT, ZERO_HIT]);
    expect(ended.map((event) => event.normal)).toEqual(Array(3).fill({ x: 0, y: 0, z: 0 }));
    // A crossed sensor ends right after it starts.
    add(world, "fixed", [0, 30, 0], { half: [0.05, 2, 2], isSensor: true });
    add(world, "dynamic", [-2, 30, 0], { half: [0.1, 0.1, 0.1], v: [240, 0, 0], ccd: true });
    const crossed = world.step(4).filter((event) => !event.started);
    expect(crossed.map((event) => event.hit)).toEqual([ZERO_HIT]);
  });

  it("a sensor pair keeps a zero public normal", async () => {
    record();
    const world = await openWorld(0);
    const zone = add(world, "fixed", [0, 0, 0], { isSensor: true });
    const inside = add(world, "dynamic", [0.8, 0, 0]);
    const wall = add(world, "fixed", [10, 0, 0]);
    const box = add(world, "dynamic", [10.9, 0, 0]);
    // The same sensor pair, its zone made last.
    const early = add(world, "dynamic", [20.8, 0, 0]);
    const late = add(world, "fixed", [20, 0, 0], { isSensor: true });
    const events = world.step(1);
    for (const [of, target] of [
      [zone, inside],
      [late, early],
    ] as const) {
      const sensed = seen(events, of, target);
      expect(sensed?.publicNormal).toEqual({ x: 0, y: 0, z: 0 });
      // The real one is in the hit, unit length, from A to B.
      expect(sensed?.normal).toEqual([1, 0, 0]);
      expect(seen(events, target, of)?.normal).toEqual([-1, 0, 0]);
    }
    // A solid pair gives the same normal twice.
    const solid = seen(events, wall, box);
    expect(Math.abs(solid?.publicNormal?.x ?? 0)).toBeCloseTo(1, 3);
    expect(solid?.normal[0]).toBeCloseTo(1, 3);
  });

  it("ties and level middles", async () => {
    record();
    const world = await openWorld(0);
    // `[offset, velocity of the target, side of the zone, side of the target]`.
    const cases = [
      // Level middles: against the velocity.
      [STILL, [3, 0, 0], RIGHT, LEFT],
      [STILL, [-3, 0, 0], LEFT, RIGHT],
      [STILL, [0, 3, 0], BOTTOM, TOP],
      [STILL, [0, -3, 0], TOP, BOTTOM],
      [STILL, [0, 0, 3], BACK, FRONT],
      [STILL, [4, 3, 0], RIGHT, LEFT],
      // A tie: Y, then Z, then X.
      [STILL, [3, 3, 0], BOTTOM, TOP],
      [STILL, [0, 3, 3], BOTTOM, TOP],
      [STILL, [3, 0, 3], BACK, FRONT],
      // At rest: one is above the other.
      [STILL, STILL, TOP, BOTTOM],
      // Centres as far apart on two axes. 0.75 is exact in an `f32`.
      [[0.75, 0.75, 0], STILL, TOP, BOTTOM],
      [[0, 0.75, 0.75], STILL, TOP, BOTTOM],
      [[0.75, 0, 0.75], STILL, FRONT, BACK],
    ] as const;
    const made = cases.map(([[dx, dy, dz], v, side, theirs], index) => {
      const x = index * 16;
      const zone = add(world, "fixed", [x, 0, 0], { isSensor: true });
      const target = add(world, "dynamic", [x + dx, dy, dz], { v });
      return { label: `${[dx, dy, dz]} at ${v}`, side, theirs, ids: [zone, target] as const };
    });
    const events = world.step(1);
    const toward = [[], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
    for (const { label, side, theirs, ids } of made) {
      const hit = seen(events, ...ids);
      expect([hit?.side, hit?.theirs], label).toEqual([side, theirs]);
      expect(hit?.normal, label).toEqual(toward[side]);
    }
    // Level middles stay level in a turned frame, wherever the pair is. At these places the
    // turned middles of two sizes differ in the last bits.
    const other = await openWorld(0);
    const turned = (
      [
        [0.37, 0.11, -0.53],
        [7.68, 9.24, -4.3],
        [51.54, 0.11, -26.92],
        [102.71, 0.11, -53.31],
      ] as const
    ).map((place) => {
      const turn = yaw(30);
      const zone = add(other, "fixed", place, { half: [0.3, 0.3, 0.3], turn, isSensor: true });
      const target = add(other, "dynamic", place, { half: [0.17, 0.17, 0.17], turn });
      return { label: `turned at ${place}`, ids: [zone, target] as const };
    });
    const pairs = other.step(1);
    for (const { label, ids } of turned) {
      const hit = seen(pairs, ...ids);
      expect([hit?.side, hit?.theirs], label).toEqual([TOP, BOTTOM]);
    }
  });

  it("two engines keep their own hits", async () => {
    record();
    const one = await openWorld(0);
    const two = await openWorld(0);
    const [zone, plus] = [
      add(one, "fixed", [0, 0, 0], { isSensor: true }),
      add(one, "dynamic", [0.8, 0, 0], { v: [1, 0, 0] }),
    ];
    const [other, minus] = [
      add(two, "fixed", [0, 0, 0], { isSensor: true }),
      add(two, "dynamic", [-0.8, 0, 0], { v: [-2, 0, 0] }),
    ];
    const first = seen(one.step(1), zone, plus);
    const second = seen(two.step(1), other, minus);
    expect([first?.side, first?.velocity[0]]).toEqual([LEFT, 1]);
    expect([second?.side, second?.velocity[0]]).toEqual([RIGHT, -2]);
    // The buffer of the first one is its own after the step and the read of the second.
    expect(seen(one.events(), zone, plus)).toEqual(first);
  });
});
