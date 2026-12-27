/**
 * Heap bytes of one `move` of the 2D `useCharacterController`, then its `grounded` and
 * `groundEntity`: on a tilted floor, in the air, and on the floor with an `onMeet` callback. Real
 * WASM, Node 22. The measured loop reads
 * no `groundNormal`: it is built when read. The velocity components are fractional, so a boxed
 * number shows.
 */
import { afterAll, expect, test } from "vitest";

import { defineActor, definePrefab, useActor, useEntityId } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";
import type { Vec2 } from "@gwenjs/math";
import { Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import * as physics2d from "../../src/index";

/** Moves per sample. Large enough that the per-sample cost vanishes in the average. */
const CALLS = 400;
const REPEATS = 15;
const WARMUP_LOOPS = 10;
const DT = 1 / 60;
/**
 * Highest accepted heap bytes per move and its two reads.
 *
 * Measured on Node v22.23.2, median of 15 GC-free samples, 12 runs of this file: 1.26 B on the
 * floor and in the air, 12 times (the empty loop). Lower it from measured runs only.
 *
 * With `onMeet` and the floor already told, same Node: 1.26 B too.
 */
const MAX_BYTES_PER_MOVE = 16;

const VELOCITIES: readonly Vec2[] = Array.from({ length: CALLS }, (_, i) => ({
  x: 0.1 + i / 1009,
  y: 0.5 + i / 1013,
}));
const Marker = defineComponent({
  name: "CharacterGateMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

let handle: RealEngineHandle | undefined;

afterAll(async () => {
  await handle?.dispose();
});

/** Median heap bytes per move and its reads, and the moves after which a read was wrong. */
async function measureMoves(
  hero: physics2d.UseCharacterControllerHandle,
  grounded: boolean,
  ground: EntityId | null,
) {
  let misses = 0;
  const drive = (velocity: Vec2): void => {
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

test("composable move", async () => {
  expect(typeof physics2d.useCharacterController, "the composable").toBe("function");
  handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  const { engine } = handle;
  await engine.use(physics2d.Physics2DPlugin({ maxEntities: 64 }));

  const spawn = async (setup: () => void, y: number, x = 0): Promise<void> => {
    const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    engine.run(() => useActor(def).spawn({ at: [x, y] }));
  };
  // A top face that rises 1 in 10 toward +x: fractional normals.
  let floor: EntityId | undefined;
  await spawn(() => {
    floor = useEntityId();
    physics2d.useStaticBody();
    physics2d.usePolygonCollider({
      points: [
        { x: -500, y: 50 },
        { x: 500, y: -50 },
        { x: 500, y: 100 },
        { x: -500, y: 100 },
      ],
    });
  }, 0);
  await handle.advance(2, DT);
  if (floor === undefined) throw new Error("no floor");

  const spawnHero = async (
    y: number,
    x?: number,
  ): Promise<physics2d.UseCharacterControllerHandle> => {
    const made: physics2d.UseCharacterControllerHandle[] = [];
    await spawn(
      () => {
        made.push(physics2d.useCharacterController());
        physics2d.useBoxCollider({ w: 16, h: 32 });
      },
      y,
      x,
    );
    const [hero] = made;
    if (hero === undefined) throw new Error("no hero");
    return hero;
  };

  // The bottom right corner of the box is just over the tilted top face.
  const onFloor = await measureMoves(await spawnHero(-17.2), true, floor);
  console.log(`hero move on a floor ${onFloor.bytes.toFixed(2)} B`);
  const inAir = await measureMoves(await spawnHero(-2000), false, null);
  console.log(`hero move in the air ${inAir.bytes.toFixed(2)} B`);

  // 100 along the floor, its top face is 10 higher.
  const listening = await spawnHero(-27.2, 100);
  const met: EntityId[] = [];
  listening.onMeet((other) => met.push(other));
  const meeting = await measureMoves(listening, true, floor);
  console.log(`hero move on a floor with onMeet ${meeting.bytes.toFixed(2)} B`);

  // Told once, by the first move: the measured moves met nothing new.
  expect(met).toEqual([floor]);
  expect(meeting.misses).toBe(0);
  expect(Math.max(meeting.bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
  expect([onFloor.misses, inAir.misses]).toEqual([0, 0]);
  expect(Math.max(onFloor.bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
  expect(Math.max(inAir.bytes, MAX_BYTES_PER_MOVE)).toBe(MAX_BYTES_PER_MOVE);
});
