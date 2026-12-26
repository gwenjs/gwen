/**
 * Heap bytes of one `move` of the 3D character controller, then its `isGrounded` and
 * `groundEntity`: on a floor and in the air. The measured loop reads neither `groundNormal` nor
 * `lastTranslation`: they are built when read. Real WASM, Node 22.
 *
 * The velocity components are fractional and change at each move, and the floor is tilted, so its
 * normal is fractional too. A whole velocity or a flat normal, (0, 1, 0), hides a boxed number:
 * code that allocates then passes.
 */
import { afterAll, beforeAll, expect, test } from "vitest";

import type { Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";

import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { CharacterControllerHandle } from "../../src/types/joints";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";

/** Moves per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
const WARMUP_LOOPS = 10;
const DT = 1 / 60;
/** Radians, about z: under the slope limit of the controller. */
const TILT = 0.1;

/**
 * Highest accepted heap bytes per move and its two reads.
 *
 * Measured on Node v22.23.2, median of 15 GC-free samples, 12 runs of this file: 1.26 B on the
 * floor and in the air, 12 times (the empty loop). On the base, a move cost 193.26 B on the floor
 * and 97.26 B in the air. The limit is under 16 B over the measure. Lower it from measured runs
 * only.
 */
const MAX_BYTES_PER_MOVE = 16;

/** One object for each move of a sample, made once. */
const VELOCITIES: readonly Vec3[] = Array.from({ length: CALLS }, (_, i) => ({
  x: 0.1 + i / 1009,
  y: -(0.5 + i / 1013),
  z: 0.1 + i / 1019,
}));

let handle: RealEngineHandle;
let floor: EntityId;

beforeAll(async () => {
  handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
  await handle.engine.use(Physics3DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0, z: 0 } }));
  const physics = handle.engine.inject("physics3d");
  floor = handle.engine.createEntity();
  physics.createBody(floor, {
    kind: "fixed",
    initialPosition: { x: 0, y: -0.5, z: 0 },
    initialRotation: { x: 0, y: 0, z: Math.sin(TILT / 2), w: Math.cos(TILT / 2) },
  });
  physics.addCollider(floor, { shape: { type: "box", halfX: 20, halfY: 0.5, halfZ: 20 } });
  await handle.advance(2, DT);
});

afterAll(async () => {
  await handle?.dispose();
});

/** A kinematic capsule with its controller, its centre at height `y`. */
async function character(y: number): Promise<{ id: EntityId; cc: CharacterControllerHandle }> {
  const physics = handle.engine.inject("physics3d");
  const id = handle.engine.createEntity();
  physics.createBody(id, { kind: "kinematic", initialPosition: { x: 0, y, z: 0 } });
  physics.addCollider(id, { shape: { type: "capsule", radius: 0.3, halfHeight: 0.5 } });
  await handle.advance(2, DT);
  return { id, cc: physics.addCharacterController(id) };
}

/**
 * Median heap bytes per move, over the samples with no collection, and the moves after which the
 * handle did not read `grounded` and `ground`.
 */
async function measureMoves(
  cc: CharacterControllerHandle,
  grounded: boolean,
  ground: EntityId | null,
): Promise<{ bytes: number; misses: number }> {
  let misses = 0;
  const drive = (velocity: Vec3): void => {
    cc.move(velocity, DT);
    if (cc.isGrounded !== grounded || cc.groundEntity !== ground) misses += 1;
  };
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(() => VELOCITIES.forEach(drive), {
      warmup: WARMUP_LOOPS,
      ops: CALLS,
    });
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  const bytes = samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
  return { bytes, misses };
}

/** `groundNormal` and `lastTranslation`: one object per move, with the values of that move. */
function checkReads(id: EntityId, cc: CharacterControllerHandle): void {
  const velocity = { x: 0.3, y: -0.7, z: 0.2 };
  const translation = { x: velocity.x * DT, y: velocity.y * DT, z: velocity.z * DT };
  cc.move(velocity, DT);
  // Before the first read: the caller reuses its object, and another handle of the entity moves.
  velocity.x = 9.5;
  velocity.y = 9.5;
  velocity.z = 9.5;
  const twin = handle.engine.inject("physics3d").addCharacterController(id);
  twin.move(velocity, DT);
  expect(twin.groundNormal).toBeNull();

  const normal = cc.groundNormal;
  const last = cc.lastTranslation;
  expect(cc.groundNormal).toBe(normal);
  expect(cc.lastTranslation).toBe(last);
  expect(last).toEqual(translation);
  expect(normal?.x).toBeCloseTo(-Math.sin(TILT), 3);
  expect(normal?.y).toBeCloseTo(Math.cos(TILT), 3);
  expect(normal?.z).toBeCloseTo(0, 3);
  expect(Number.isInteger(normal?.x)).toBe(false);
  expect(Number.isInteger(normal?.y)).toBe(false);

  const keptNormal = { ...normal };
  const keptLast = { ...last };
  cc.move({ x: -0.4, y: -0.9, z: -0.6 }, DT);
  expect(cc.groundNormal).not.toBe(normal);
  expect(cc.lastTranslation).not.toBe(last);
  expect(cc.lastTranslation).toEqual({ x: -0.4 * DT, y: -0.9 * DT, z: -0.6 * DT });
  expect(normal).toEqual(keptNormal);
  expect(last).toEqual(keptLast);
}

test("move on a floor allocates nothing and keeps its reads", async () => {
  // The bottom of the capsule is just over the tilted top face of the floor.
  const { id, cc } = await character(0.83);
  checkReads(id, cc);

  const { bytes, misses } = await measureMoves(cc, true, floor);
  console.log(`move on a floor ${bytes.toFixed(2)} B`);
  expect(misses).toBe(0);
  expect(Math.max(bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
});

test("move in the air allocates nothing and has no ground", async () => {
  const { cc } = await character(50);

  const { bytes, misses } = await measureMoves(cc, false, null);
  console.log(`move in the air ${bytes.toFixed(2)} B`);
  expect(misses).toBe(0);
  expect(cc.groundNormal).toBeNull();
  expect(Math.max(bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
});
