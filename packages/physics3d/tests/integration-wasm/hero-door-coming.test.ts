/**
 * A 3D hero by a kinematic door that comes: real WASM, dev and production, 30 and 60 fps, the loop
 * of the guide and gravity at each frame, along x. A door "at speed" moves before the hero is near
 * it: it starts 0.5 s of its travel farther. "Inside" and "gap" are read after each frame, between
 * their side and the face of the door.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineCollisions } from "@gwenjs/physics-core";
import { disposeActorWorlds } from "../support/actor-world";
import {
  CELLS,
  OFFSETS,
  position,
  RADIUS,
  SKIN,
  stage,
  type Cell,
  type Flat,
  type Lane,
  type Part,
  type Room,
} from "../support/hero-door";

afterEach(disposeActorWorlds);

/** Half the thickness of a door: 0.2 m. */
const THIN = 0.1;
const SPEEDS = [0.5, 1, 2, 4];
const GAP_MOST = 0.07;

/** A lane where a door comes at `speed` and the hero, at x = 0, walks at `walk`. */
type Coming = Lane & { speed: number; walk: Flat };

/** Where a box of a lane starts along z. */
const FROM = -1.5;
/** Where it ends: a hero who walks along stays by their own, and does not reach the next lane. */
const TO = 9.5;

/** A box `w` thick with its centre at `x`, from `FROM` to `to` along z. */
function slab(x: number, w: number, door: boolean, to = TO): Part {
  return { at: [x, (FROM + to) / 2], w, d: to - FROM, door };
}

/** The centre of the door is at 1 m and `off`, and `lead` seconds of its travel farther. */
function coming(off: number, speed: number, walk: Flat, lead = 0.5, to = TO): Coming {
  const door = slab(1 + off + lead * speed, 2 * THIN, true, to);
  return { yaw: 0, off, parts: [door], start: [0, 0], speed, walk };
}

/** Each speed of a door, from each start offset, at a hero who walks at `walk`. */
const atEachSpeed = (walk: Flat) =>
  SPEEDS.flatMap((speed) => OFFSETS.map((off) => coming(off, speed, walk)));

type Place = ReturnType<typeof position>;

/** The staged lanes, each hero at their walk. `come` starts every door. */
async function open<L extends Coming>(cell: Cell, lanes: readonly L[], room?: Room) {
  const set = await stage(cell, lanes, "door", undefined, room);
  const of = <T>(all: readonly T[], i: number): T => {
    const found = all[i];
    if (found === undefined) throw new Error(`no lane ${i}`);
    return found;
  };
  const face = (i: number) => position(set.world, of(set.doors, i).id).x - THIN;
  set.heroes.forEach((hero, i) => ([hero.walk.x, hero.walk.z] = of(lanes, i).walk));
  const come = () => lanes.forEach((lane, i) => (of(set.doors, i).speed.x = -lane.speed));
  /** Each lane after each frame of `seconds`: `inside` is under 0 while there is a gap. */
  const play = (
    seconds: number,
    each: (lane: L, i: number, inside: number, at: Place, frame: number) => void,
  ) =>
    set.run(seconds, (frame) =>
      set.read().forEach((at, i) => each(of(lanes, i), i, at.x + RADIUS - face(i), at, frame)),
    );
  return { ...set, of, face, come, play };
}

const cellsOf = (loop: Cell["loop"]) => CELLS.filter((cell) => cell.loop === loop);

/**
 * Doors at each speed, from each offset, at a hero who walks at 2 and 3 m/s for 2.2 s. Returns the
 * lanes whose `inside` of each frame `ok` refuses.
 */
async function refused(
  cells: readonly Cell[],
  toward: (speed: number) => Flat,
  ok: (insides: readonly number[]) => boolean,
) {
  const wrong: object[] = [];
  for (const cell of cells) {
    for (const walk of [2, 3]) {
      const lanes = atEachSpeed(toward(walk));
      const set = await open(cell, lanes);
      set.come();
      const insides = lanes.map((): number[] => []);
      await set.play(2.2, (_, i, inside) => set.of(insides, i).push(inside));
      lanes.forEach(({ speed, off }, i) => {
        const read = set.of(insides, i);
        const seen = { deepest: Math.max(...read), end: read.at(-1) };
        if (!ok(read)) wrong.push({ ...cell, walk, speed, off, ...seen });
      });
      await set.world.close();
    }
  }
  return wrong;
}

/** Walking along: at most 1 mm inside, and the door does not stay away. */
const along = (loop: Cell["loop"]) =>
  refused(
    cellsOf(loop),
    (speed) => [0, speed],
    (insides) => Math.max(...insides) <= 0.001 && Math.max(...insides) >= -GAP_MOST,
  );

/** Walls 0.1 and 0.2 m thick, by half of it. */
const HALVES = [0.05, 0.1];
/** From their back to the wall. */
const BACKS = [0.02, 0.2];
const CRUSH_SPEEDS = [0.25, 0.5, 1, 2, 5];
/** Along the door, at 2 and 3 m/s, then across: into the door and into the wall. */
const CRUSH_WALKS: readonly Flat[] = [
  [0, 2],
  [0, 3],
  [2, 2],
  [-2, 2],
];
/** The door and the wall of a crush: at 3 m/s and by the slowest door, a hero does not pass them. */
const LONG = 20.5;
const APART = 24;
/** The height their centre never passes: the top of a wall and a door is at 2 m. */
const HIGHEST = 1.9;

/**
 * Doors from 1 m that crush a hero on a static wall `2 * half` thick, `back` behind them. Each hero
 * is read until the face of their door reaches the one of the wall. `behind`: their centre is past
 * the middle of the wall at a read, at any height. `climbed`: it is over `HIGHEST` at a read.
 */
async function crush(
  cell: Cell,
  half: number,
  back: number,
  speeds: readonly number[],
  walks: readonly Flat[],
) {
  const wall = -(RADIUS + back);
  const lanes = speeds.flatMap((speed) =>
    walks.flatMap((walk) =>
      OFFSETS.map((off) => {
        const lane = coming(off, speed, walk, 0, LONG);
        return { ...lane, parts: [...lane.parts, slab(wall - half, 2 * half, false, LONG)] };
      }),
    ),
  );
  // The floor grows with the world: it ends one lane past the last. For a walking world that is
  // 500.5 m, the shortest of the four floors measured (500.5, 600, 1,000 and 3,000 m), and the
  // counts move by a few with the floor. One lane still fails there: the test does not hide it.
  const floor = lanes.length * APART + LONG;
  const set = await open(cell, lanes, { apart: APART, floor });
  set.come();
  const arrived = lanes.map(() => false);
  /** Along z in their lane, when the door reaches the wall. */
  const along = lanes.map(() => Number.NaN);
  const behind = lanes.map(() => false);
  const climbed = lanes.map(() => false);
  await set.play(1.45 / Math.min(...speeds) + 0.1, (_, i, _inside, { x, y, z }) => {
    if (set.of(arrived, i)) return;
    arrived[i] = set.face(i) <= wall + 1e-4;
    along[i] = z - i * APART;
    behind[i] ||= x < wall - half;
    climbed[i] ||= y > HIGHEST;
  });
  await set.world.close();
  expect(arrived, "each door reaches the wall").not.toContain(false);
  const gone = along.filter((z) => !(z > FROM && z < LONG));
  expect(gone, "each hero is still between their door and their wall").toEqual([]);
  const those = (read: readonly boolean[]) =>
    lanes
      .filter((_, i) => set.of(read, i))
      .map(({ speed, walk, off }) => ({ ...cell, half, back, speed, walk, off }));
  return { behind: those(behind), climbed: those(climbed) };
}

/**
 * Lanes of the test below where a still hero ends behind the wall on the WASM of 97f18ee14, before
 * the push: 200 in each loop.
 */
const BEHIND_BEFORE = { guide: 3, gravity: 0 };

/**
 * Of the 1,600 walking lanes of the crush, those that end behind the wall and those that climb over
 * `HIGHEST` on the WASM of 97f18ee14, before the push. On the one of 0e772b9e8, before the crush was
 * guarded, they are 12 and 35.
 */
const WALKING_BEFORE = { behind: 1, climbed: 2 };
/** The crush is split into short tests: each world of it is its own, and one test counts it. */
const CRUSH_CASES = HALVES.flatMap((half) =>
  BACKS.flatMap((back) => CELLS.map(({ loop, fps }) => ({ half, back, loop, fps }))),
);
const WALKING_CASES = CRUSH_CASES.flatMap((one) =>
  CRUSH_SPEEDS.map((speed) => ({ ...one, speed })),
);
type Crushed = Awaited<ReturnType<typeof crush>>;
/** The check of a total: it needs what each of its cases counted. */
const COUNTED = "every case counted before this test: run the whole file";

const Groups = defineCollisions({ hero: ["ground"], ground: [], door: [] });

describe("a 3D hero by a door that comes", () => {
  it("along a coming door, guide loop", async () => {
    expect(await along("guide")).toEqual([]);
  });

  it("along a coming door, gravity", async () => {
    expect(await along("gravity")).toEqual([]);
  });

  /** What each walking case counted, for the test after them: the tests of a file run in order. */
  const walking: Crushed[] = [];

  it.each(WALKING_CASES)(
    "counts a walking crush, half $half, $back m behind, $loop loop, $fps fps, door at $speed m/s",
    async ({ half, back, loop, fps, speed }) => {
      walking.push(await crush({ fps, loop }, half, back, [speed], CRUSH_WALKS));
    },
  );

  it("walks, crushed on a thin wall", () => {
    expect(walking.length, COUNTED).toBe(WALKING_CASES.length);
    const behind = walking.flatMap((found) => found.behind);
    const climbed = walking.flatMap((found) => found.climbed);
    expect.soft(behind.length, "behind the wall").toBeLessThanOrEqual(WALKING_BEFORE.behind);
    expect.soft(climbed.length, "over the top").toBeLessThanOrEqual(WALKING_BEFORE.climbed);
  });

  const still: (Crushed & { loop: Cell["loop"] })[] = [];

  it.each(CRUSH_CASES)(
    "counts a still crush, half $half, $back m behind, $loop loop, $fps fps",
    async ({ half, back, loop, fps }) => {
      const found = await crush({ fps, loop }, half, back, CRUSH_SPEEDS, [[0, 0]]);
      still.push({ loop, ...found });
    },
  );

  it("stands still, crushed on a thin wall", () => {
    expect(still.length, COUNTED).toBe(CRUSH_CASES.length);
    expect
      .soft(
        still.flatMap((found) => found.climbed),
        "never climbs",
      )
      .toEqual([]);
    for (const loop of ["guide", "gravity"] as const) {
      const behind = still.filter((one) => one.loop === loop).flatMap((found) => found.behind);
      const name = `behind the wall, ${loop} loop`;
      expect.soft(behind.length, name).toBeLessThanOrEqual(BEHIND_BEFORE[loop]);
    }
  });

  it.each(CELLS)("walks into a coming door, $loop loop, $fps fps", async (cell) => {
    const wrong = await refused(
      [cell],
      (speed) => [speed, 0],
      (insides) => {
        const met = insides.findIndex((inside) => inside >= -GAP_MOST);
        const held = (inside: number, frame: number) => frame < met || inside >= -GAP_MOST;
        return met >= 0 && Math.max(...insides) <= 0.001 && insides.every(held);
      },
    );
    expect(wrong).toEqual([]);
  });

  it("a coming door that touches or has entered him", async () => {
    const lanes = [0, 0.05, 0.2].flatMap((depth) =>
      [2, 3].flatMap((walk) => OFFSETS.map((off) => ({ ...coming(off, 1, [0, walk], 0), depth }))),
    );
    const wrong: object[] = [];
    for (const cell of cellsOf("guide")) {
      const set = await open(cell, lanes);
      await set.run(0.3);
      const from = lanes.map((_, i) => set.face(i));
      set.read().forEach((at, i) => {
        const x = set.face(i) - RADIUS + set.of(lanes, i).depth;
        set.of(set.heroes, i).hero.teleport(x, at.y, at.z);
      });
      set.come();
      /** The frame each door first moved at. */
      const first: (number | undefined)[] = lanes.map(() => undefined);
      const gaps = lanes.map(() => Number.NaN);
      await set.play(0.3, (_, i, inside, _at, frame) => {
        if (Math.abs(set.face(i) - set.of(from, i)) > 1e-6) first[i] ??= frame;
        if (frame === (first[i] ?? Number.NaN) + 1) gaps[i] = -inside;
      });
      lanes.forEach(({ depth, walk, off }, i) => {
        const gap = set.of(gaps, i);
        if (Math.abs(gap - SKIN) <= 0.001) return;
        wrong.push({ ...cell, depth, walk: walk[1], off, gap });
      });
      await set.world.close();
    }
    expect(wrong).toEqual([]);
  });

  it("an excluded coming door does not push", async () => {
    const lanes = atEachSpeed([0, 2]).map((lane) => ({
      ...lane,
      group: Groups.hero,
      parts: lane.parts.map((part) => ({ ...part, group: Groups.door })),
    }));
    const wrong: object[] = [];
    for (const cell of CELLS) {
      const trace = async (comes: boolean) => {
        const set = await open(cell, lanes);
        if (comes) set.come();
        const reads = lanes.map((): { x: number; inside: number }[] => []);
        await set.play(3.2, (_, i, inside, { x }) => set.of(reads, i).push({ x, inside }));
        await set.world.close();
        return reads;
      };
      const [comes, stands] = [await trace(true), await trace(false)];
      lanes.forEach(({ speed, off }, i) => {
        const [read, alone] = [comes[i] ?? [], stands[i] ?? []];
        const far = Math.max(...read.map(({ x }, f) => Math.abs(x - (alone[f]?.x ?? Number.NaN))));
        const through = Math.max(...read.map(({ inside }) => inside));
        // The face of the door goes past their far side.
        if (far <= 0.001 && through > 2 * RADIUS) return;
        wrong.push({ ...cell, speed, off, moved: far, through });
      });
    }
    expect(wrong).toEqual([]);
  });

  it("onMeet tells a coming door", async () => {
    const lanes = atEachSpeed([0, 3]);
    const wrong: object[] = [];
    for (const cell of CELLS) {
      const set = await open(cell, lanes);
      /** The moves that told the door of the lane, and the one that first displaced its hero. */
      const told = lanes.map((): number[] => []);
      const moved: (number | undefined)[] = lanes.map(() => undefined);
      let move = 0;
      set.heroes.forEach(({ hero }, i) => {
        hero.onMeet((other) => {
          if (other === set.of(set.doors, i).id) set.of(told, i).push(move);
        });
      });
      set.come();
      await set.play(2.2, (_, i, _inside, { x }, frame) => {
        // The walk alone drifts them by 1 mm at most. A read shows the move of the frame before.
        if (Math.abs(x) > 0.005) moved[i] ??= frame - 1;
        move = frame + 1;
      });
      lanes.forEach(({ speed, off }, i) => {
        const moves = set.of(told, i);
        const once = new Set(moves).size === moves.length;
        // At 60 fps a door can be a whole frame of its travel from them and within the 0.07 m
        // where Rapier takes them along: it is told a move or more later.
        const sameMove = cell.loop === "guide" && cell.fps === 30 && speed === 4;
        const onTime = !sameMove || (moved[i] !== undefined && moves[0] === moved[i]);
        if (once && onTime) return;
        wrong.push({ ...cell, speed, off, told: moves.slice(0, 3), moved: moved[i] });
      });
      await set.world.close();
    }
    expect(wrong).toEqual([]);
  });
});
