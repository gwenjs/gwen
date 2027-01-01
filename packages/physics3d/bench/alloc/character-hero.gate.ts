/**
 * Heap bytes of one `move` of `useCharacterController`, then its `grounded` and `groundEntity`:
 * on a tilted floor and in the air. Real WASM, Node 22. The measured loop reads no
 * `groundNormal`: it is built when read. The velocity components are fractional, as in
 * `physics3d-character.gate.ts`, so a boxed number shows. The same hero on the floor is measured
 * again with an `onMeet` callback and nothing new to meet: a second one there costs 16 B alone.
 * A second test measures a `face` and a `move` together, the direction new at each call.
 */
import { existsSync } from "node:fs";
import { afterAll, expect, test } from "vitest";

import { useEntityId, useTransform3D } from "#gwen/actor";
import { measureAllocations } from "@gwenjs/core/testing";
import type { Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { disposeActorWorlds, openActorWorld } from "../../tests/support/actor-world";

const SOURCE = new URL("../../src/composables/use-character-controller.ts", import.meta.url);
type Character = typeof import("../../src/composables/use-character-controller");
type Hero = ReturnType<Character["useCharacterController"]>;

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
 * floor and in the air, 12 times (the empty loop). Lower it from measured runs only.
 */
const MAX_BYTES_PER_MOVE = 16;

const VELOCITIES: readonly Vec3[] = Array.from({ length: CALLS }, (_, i) => ({
  x: 0.1 + i / 1009,
  y: -(0.5 + i / 1013),
  z: 0.1 + i / 1019,
}));

afterAll(disposeActorWorlds);

/** Median heap bytes per move and its reads, and the moves after which a read was wrong. */
async function measureMoves(hero: Hero, grounded: boolean, ground: EntityId | null) {
  let misses = 0;
  const drive = (velocity: Vec3): void => {
    hero.move(velocity, DT);
    if (hero.grounded !== grounded || hero.groundEntity !== ground) misses += 1;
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

/** A world with a tilted floor, and a spawn of heroes over it. */
async function openFloor() {
  expect(existsSync(SOURCE), "the useCharacterController composable").toBe(true);
  const character: Character = await import(SOURCE.pathname);
  const world = await openActorWorld(0);
  const floor = world.engine.createEntity();
  world.physics.createBody(floor, {
    kind: "fixed",
    initialPosition: { x: 0, y: -0.5, z: 0 },
    initialRotation: { x: 0, y: 0, z: Math.sin(TILT / 2), w: Math.cos(TILT / 2) },
  });
  world.physics.addCollider(floor, { shape: { type: "box", halfX: 20, halfY: 0.5, halfZ: 20 } });
  await world.advance(2);

  const spawn = async (y: number): Promise<Hero> => {
    const made: Hero[] = [];
    await world.spawn(() => {
      useTransform3D().setPosition(0, y, 0);
      useEntityId();
      made.push(character.useCharacterController());
      useCapsuleCollider({ radius: 0.3, height: 1 });
    });
    const [hero] = made;
    if (hero === undefined) throw new Error("no hero");
    return hero;
  };
  return { floor, spawn };
}

test("composable move", async () => {
  const { floor, spawn } = await openFloor();

  // The bottom of the capsule is just over the tilted top face of the floor.
  const grounded = await spawn(0.83);
  const onFloor = await measureMoves(grounded, true, floor);
  console.log(`hero move on a floor ${onFloor.bytes.toFixed(2)} B`);
  let told = 0;
  grounded.onMeet(() => void (told += 1));
  grounded.move({ x: 0, y: -0.5, z: 0 }, DT);
  const listening = await measureMoves(grounded, true, floor);
  console.log(`hero move that listens ${listening.bytes.toFixed(2)} B`);
  expect([told, listening.misses]).toEqual([1, 0]);
  expect(Math.max(listening.bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
  const inAir = await measureMoves(await spawn(50), false, null);
  console.log(`hero move in the air ${inAir.bytes.toFixed(2)} B`);

  expect([onFloor.misses, inAir.misses]).toEqual([0, 0]);
  expect(Math.max(onFloor.bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
  expect(Math.max(inAir.bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
});

test("composable face and move", async () => {
  const { spawn } = await openFloor();
  const hero = await spawn(0.83);
  expect(typeof hero.face, "face").toBe("function");
  const drive = (velocity: Vec3): void => {
    // Fractional, and not that of the call before.
    hero.face(velocity.x, velocity.z);
    hero.move(velocity, DT);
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
  console.log(`hero face and move ${bytes.toFixed(2)} B`);
  expect(Math.max(bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
});
