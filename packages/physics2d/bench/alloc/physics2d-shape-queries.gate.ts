/**
 * `castShape` with `out` and the step of `useShapeCast` allocate nothing when a game casts the
 * three kinds of shape, with fractional sizes and fractional answers that change at each call.
 * The step of `useOverlap` allocates nothing when its lists shrink, empty and fill again.
 * The first case leaves `angle` and `maxDist` out: with them it can box. Real WASM, Node 22.
 */
import { setFlagsFromString } from "node:v8";
import { afterAll, beforeAll, expect, test } from "vitest";

import "../../src/augment";
import * as physics2d from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { RaycastResult } from "../../src/types/index";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";

/** The order of optimization of the bad case at each run, as in `physics2d-raycast.gate.ts`. */
setFlagsFromString("--invocation-count-for-turbofan=1000");

/** Calls per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
const WARMUP_LOOPS = 10;
/**
 * Highest accepted heap bytes per `castShape`. One boxed number is 16 B, so one allocation is over
 * it. Lower it from measured runs only.
 */
const MAX_BYTES_PER_CAST = 4;
/** An integer is stored in the field itself and hides an allocation: most answers are not. */
const MIN_FRACTIONAL = 900;

/**
 * Integer origins and directions, as in the ray gate. The answers are fractional: a ball, hit off
 * its centre.
 */
const ORIGIN = { x: 0, y: 0 };
const DIRECTION = { x: 1, y: 0 };

/** A new origin at each cast, written in the same object. */
function moving() {
  ORIGIN.x = (ORIGIN.x + 1) % 7;
  ORIGIN.y = (ORIGIN.y + 1) % 5;
}

let handle: RealEngineHandle;

beforeAll(async () => {
  handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
  const physics = handle.engine.inject("physics2d");
  const ball = handle.engine.createEntity();
  physics.addRigidBody(ball, "fixed", 20, 0);
  physics.addBallCollider(ball, 8, { colliderId: 7 });
  await handle.advance(2, 1 / 60);
});

afterAll(async () => {
  await handle.dispose();
});

/** Median heap bytes per call of `run`, over the samples with no collection. */
async function bytesPerCall(run: () => void): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(
      () => {
        for (let i = 0; i < CALLS; i++) run();
      },
      { warmup: WARMUP_LOOPS, ops: CALLS },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return [...samples].sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}

test("castShape into out allocates nothing", async () => {
  expect(typeof physics2d.castShape).toBe("function");
  const physics = handle.engine.inject("physics2d");
  // One object layout per kind, and no whole half size: what V8 can box when the kinds mix.
  const at = { origin: ORIGIN, direction: DIRECTION };
  const box: physics2d.CastShapeOpts = { ...at, shape: { type: "box", w: 2.3, h: 1.7 } };
  const ball: physics2d.CastShapeOpts = { ...at, shape: { type: "sphere", radius: 0.7 } };
  const capsule: physics2d.CastShapeOpts = {
    ...at,
    shape: { type: "capsule", radius: 0.7, height: 3.3 },
  };
  const out: RaycastResult = physics2d.castShape(physics, box);
  const perThree = await bytesPerCall(() => {
    moving();
    physics2d.castShape(physics, box, out);
    physics2d.castShape(physics, ball, out);
    physics2d.castShape(physics, capsule, out);
  });
  const bytes = perThree / 3;
  let fractional = 0;
  for (let i = 0; i < CALLS; i++) {
    moving();
    for (const options of [box, ball, capsule]) {
      physics2d.castShape(physics, options, out);
      if (out.hit && !Number.isInteger(out.distance)) fractional += 1;
    }
  }
  console.log(`${bytes.toFixed(2)} B per castShape into out, ${fractional} fractional distances`);
  expect(bytes).toBeLessThanOrEqual(MAX_BYTES_PER_CAST);
  expect(fractional).toBeGreaterThanOrEqual(MIN_FRACTIONAL);
});

let turn = 0;

/** Writes in `options` a fractional `angle` and `maxDist`, others than those of the cast before. */
function aim(options: physics2d.CastShapeOpts) {
  turn = (turn + 1) % 11;
  options.angle = turn * 0.1 + 0.05;
  options.maxDist = 99.5 + turn * 0.25;
}

test("castShape into out allocates nothing with a changing angle and maxDist", async () => {
  const physics = handle.engine.inject("physics2d");
  const at = { origin: ORIGIN, direction: DIRECTION, angle: 0.5, maxDist: 99.5 };
  const box: physics2d.CastShapeOpts = { ...at, shape: { type: "box", w: 2.3, h: 1.7 } };
  const ball: physics2d.CastShapeOpts = { ...at, shape: { type: "sphere", radius: 0.7 } };
  const capsule: physics2d.CastShapeOpts = {
    ...at,
    shape: { type: "capsule", radius: 0.7, height: 3.3 },
  };
  const out: RaycastResult = physics2d.castShape(physics, box);
  const perThree = await bytesPerCall(() => {
    moving();
    aim(box);
    physics2d.castShape(physics, box, out);
    aim(ball);
    physics2d.castShape(physics, ball, out);
    aim(capsule);
    physics2d.castShape(physics, capsule, out);
  });
  const bytes = perThree / 3;
  let fractional = 0;
  for (let i = 0; i < CALLS; i++) {
    moving();
    for (const options of [box, ball, capsule]) {
      aim(options);
      physics2d.castShape(physics, options, out);
      if (out.hit && !Number.isInteger(out.distance)) fractional += 1;
    }
  }
  console.log(`${bytes.toFixed(2)} B per aimed castShape into out, ${fractional} fractional`);
  expect(bytes).toBeLessThanOrEqual(MAX_BYTES_PER_CAST);
  expect(fractional).toBeGreaterThanOrEqual(MIN_FRACTIONAL);
});

const DT = 1 / 60;
const FRAMES = 100;
const SHAPES = 64;
/**
 * Highest accepted heap bytes per shape cast per frame, over the same frames with no cast. One
 * boxed number is 16 B, so one allocation per cast is over it. Lower it from measured runs only.
 */
const MAX_BYTES_PER_HELD_CAST = 4;

test("64 shape casts allocate nothing", async () => {
  expect(typeof physics2d.useShapeCast).toBe("function");

  /** Median heap bytes per frame, over the samples with no collection. */
  const bytesPerFrame = async () => {
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(() => handle.advance(FRAMES, DT), {
        warmup: WARMUP_LOOPS,
        ops: FRAMES,
      });
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(samples.length).toBeGreaterThanOrEqual(3);
    return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
  };

  const bare = await bytesPerFrame();
  // A new origin and angle at each cast, not whole; the origin written in the same object.
  const at = { x: 0.5, y: 0.5 };
  let casts = 0;
  const origin = () => {
    casts += 1;
    at.x = (casts % 89) * 0.0625 + 0.03;
    at.y = (casts % 83) * 0.03125 + 0.01;
    return at;
  };
  const angle = () => (casts % 79) * 0.03125 + 0.02;
  // The three kinds mixed, with no whole half size.
  const sizes: readonly physics2d.QueryShape[] = [
    { type: "box", w: 2.3, h: 1.7 },
    { type: "sphere", radius: 0.7 },
    { type: "capsule", radius: 0.7, height: 3.3 },
  ];
  const sweeps = handle.engine.run(() =>
    Array.from({ length: SHAPES }, (_, index) => {
      const shape = sizes[index % sizes.length];
      if (shape === undefined) throw new Error("no shape");
      return physics2d.useShapeCast({ shape, origin, angle, direction: DIRECTION });
    }),
  );
  const held = await bytesPerFrame();

  const distances = new Set<number>();
  for (let frame = 0; frame < 20; frame++) {
    await handle.advance(1, DT);
    for (const sweep of sweeps) {
      if (!Number.isInteger(sweep.distance)) distances.add(sweep.distance);
    }
  }
  for (const sweep of sweeps) sweep.dispose();

  const perCast = (held - bare) / SHAPES;
  console.log(
    `frame ${bare.toFixed(2)} B with no shape cast, ${held.toFixed(2)} B with ${SHAPES}: ` +
      `${perCast.toFixed(2)} B per shape cast, ${distances.size} fractional distances`,
  );
  expect(distances.size).toBeGreaterThan(SHAPES);
  expect(perCast).toBeLessThanOrEqual(MAX_BYTES_PER_HELD_CAST);
});

/**
 * Highest accepted heap bytes per overlap per frame, over the same frames with no overlap. A list
 * that is given back and grown again costs more than 100 B. Lower it from measured runs only.
 */
const MAX_BYTES_PER_OVERLAP = 4;

test("64 overlaps allocate nothing", async () => {
  expect(typeof physics2d.useOverlap).toBe("function");
  const physics = handle.engine.inject("physics2d");
  // Three small balls in a row, far from the ball of the casts.
  for (const x of [1000, 1001, 1002]) {
    const id = handle.engine.createEntity();
    physics.addRigidBody(id, "fixed", x, 0);
    physics.addBallCollider(id, 0.5);
  }

  /** Median heap bytes per frame, over the samples with no collection. */
  const bytesPerFrame = async () => {
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(() => handle.advance(FRAMES, DT), {
        warmup: WARMUP_LOOPS,
        ops: FRAMES,
      });
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(samples.length).toBeGreaterThanOrEqual(3);
    return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
  };

  const bare = await bytesPerFrame();
  // A new origin at each query, not whole, written in the same object: from 992 to 1009. With 67
  // places for 64 overlaps, each one moves back 0.75 per frame: its list shrinks, empties, fills.
  const at = { x: 0.5, y: 0.5 };
  let queries = 0;
  const origin = () => {
    queries += 1;
    at.x = 992 + (queries % 67) * 0.25 + 0.03;
    at.y = (queries % 83) * 0.001 + 0.01;
    return at;
  };
  const angle = () => (queries % 79) * 0.03125 + 0.02;
  const sizes: readonly physics2d.QueryShape[] = [
    { type: "box", w: 2.3, h: 1.7 },
    { type: "sphere", radius: 1.7 },
    { type: "capsule", radius: 0.7, height: 3.3 },
  ];
  const zones = handle.engine.run(() =>
    Array.from({ length: SHAPES }, (_, index) => {
      const shape = sizes[index % sizes.length];
      if (shape === undefined) throw new Error("no shape");
      return physics2d.useOverlap({ shape, origin, angle });
    }),
  );
  const held = await bytesPerFrame();

  // The lists do change: some empty, some fill from 0 with several, some shrink and stay.
  const counts = zones.map(() => 0);
  let emptied = 0;
  let filled = 0;
  let shrunk = 0;
  for (let frame = 0; frame < 67; frame++) {
    await handle.advance(1, DT);
    zones.forEach((zone, index) => {
      const before = counts[index] ?? 0;
      if (before > 0 && zone.count === 0) emptied += 1;
      if (before === 0 && zone.count > 1) filled += 1;
      if (zone.count > 0 && zone.count < before) shrunk += 1;
      counts[index] = zone.count;
    });
  }
  for (const zone of zones) zone.dispose();

  const perOverlap = (held - bare) / SHAPES;
  console.log(
    `frame ${bare.toFixed(2)} B with no overlap, ${held.toFixed(2)} B with ${SHAPES}: ` +
      `${perOverlap.toFixed(2)} B per overlap, ${emptied} emptied, ${filled} filled, ` +
      `${shrunk} shrunk`,
  );
  expect(emptied).toBeGreaterThan(SHAPES);
  expect(filled).toBeGreaterThan(0);
  expect(shrunk).toBeGreaterThan(SHAPES);
  expect(perOverlap).toBeLessThanOrEqual(MAX_BYTES_PER_OVERLAP);
});
