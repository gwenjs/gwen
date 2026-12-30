/**
 * A kinematic body that comes at a 2D hero pushes it (#2169): real WASM, public API, `defineActor`,
 * dev and production, 30 and 60 fps. Places are in metres with y up, speeds in m/s.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { EntityId } from "@gwenjs/schema";
import {
  disposeViews,
  HALF,
  line,
  openView,
  RATES,
  REST,
  SHAPES,
  SPEEDS,
  still,
  type BlockSpec,
  type Hero,
  type HeroSpec,
  type Point,
} from "../support/hero-door";

afterEach(disposeViews);

/** One case: it has a lane of its world to itself. */
interface Run {
  readonly name: string;
  readonly blocks: readonly BlockSpec[];
  readonly heroes: readonly HeroSpec[];
  readonly secs: number;
}

/** The places at a frame, without the lane. */
interface Frame {
  readonly heroes: readonly Point[];
  readonly blocks: readonly Point[];
}

interface Played {
  readonly run: Run;
  readonly frames: Frame[];
  readonly heroes: readonly Hero[];
  readonly blocks: readonly EntityId[];
}

/** A side view and its two loops, then a top view. */
const VIEWS = [
  { top: false, gravity: false },
  { top: false, gravity: true },
  { top: true, gravity: false },
] as const;
const LOOPS = [false, true] as const;
/** A test that is split plays one rate, with one speed or one loop. */
const RATE_SPEEDS = RATES.flatMap((hz) => SPEEDS.map((speed) => [hz, speed] as const));
const RATE_LOOPS = RATES.flatMap((hz) => LOOPS.map((gravity) => [hz, gravity] as const));

/** Plays the runs of one world, each in its lane and over its own time. */
async function play(hz: number, top: boolean, runs: readonly Run[]): Promise<Played[]> {
  const view = await openView(hz, top);
  const pitch = top ? 30 : 12;
  const lanes = runs.map((run, i) => {
    const up = (i - (runs.length - 1) / 2) * pitch;
    const blocks = run.blocks.map((block) =>
      view.addBlock({
        ...block,
        path: (seconds) => {
          const [x, y] = block.path(seconds);
          return [x, y + up];
        },
      }),
    );
    const heroes = run.heroes.map((hero) =>
      view.addHero({ ...hero, at: [hero.at[0], hero.at[1] + up] }),
    );
    const frames: Frame[] = [];
    return { run, up, blocks, heroes, frames, last: Math.ceil(run.secs * hz) };
  });
  await view.run(Math.max(...lanes.map((lane) => lane.last)), (frame) => {
    for (const lane of lanes) {
      if (frame > lane.last) continue;
      const read = (id: EntityId): Point => {
        const [x, y] = view.place(id);
        return [x, y - lane.up];
      };
      lane.frames.push({
        heroes: lane.heroes.map((hero) => read(hero.id)),
        blocks: lane.blocks.map(read),
      });
    }
  });
  // A block that does not follow its path proves nothing. It is one frame behind.
  const lost = lanes.filter((lane) =>
    lane.run.blocks.some((block, i) => {
      const [x, y] = block.path((lane.last - 1) / hz);
      const at = lane.frames.at(-1)?.blocks[i];
      return !at || Math.hypot(at[0] - x, at[1] - y) > 0.01;
    }),
  );
  expect(
    lost.map((lane) => lane.run.name),
    "blocks off their path",
  ).toEqual([]);
  return lanes;
}

/** The runs that `broke` picks, as a count and the first of them. */
function tally<T extends Played>(played: readonly T[], broke: (one: T) => boolean) {
  const bad = played.filter(broke);
  return { runs: played.length, broken: bad.length, first: bad[0]?.run.name };
}
const none = (runs: number) => ({ runs, broken: 0, first: undefined });

/** The farthest a hero of `a` is from the same hero of `b`, at the same frame. */
function apart(a: Played, b: Played | undefined): number {
  const far = a.frames.map((frame, i) => {
    const [mine, other] = [frame.heroes[0], b?.frames[i]?.heroes[0]];
    return mine && other ? Math.hypot(mine[0] - other[0], mine[1] - other[1]) : Infinity;
  });
  return Math.max(...far);
}

/** Each run of `runs`, with how far its hero goes from its place in the same run of `as`. */
async function moved(hz: number, top: boolean, runs: readonly Run[], as: readonly Run[]) {
  const [got, wanted] = [await play(hz, top, runs), await play(hz, top, as)];
  return got.map((one, i) => ({ ...one, far: apart(one, wanted[i]) }));
}

const floor = (length = 80): BlockSpec => ({
  size: [length, 1],
  path: still(0, -0.5),
  fixed: true,
});
/** A hero one gap over the floor, or in the middle of a top view. */
const stand = (top: boolean, more: Omit<HeroSpec, "at">): HeroSpec => ({
  ...more,
  at: [0, top ? 0 : REST],
});
/** A door 0.2 thick, higher than any jump: its middle at `x`, moving by `speed` along x. */
const door = (top: boolean, x: number, speed: number): BlockSpec => ({
  size: [0.2, top ? 24 : 5],
  path: line([x, top ? 0 : 2.55], [speed, 0]),
});

/** A door that stops face on a wall `thick`, `gap` behind a hero at x = 0. */
function crush(
  { top, length, speed }: { top: boolean; length: number; speed: number },
  [thick, gap]: Point,
  hero: HeroSpec,
): Omit<Run, "name"> & { middle: number } {
  const [face, from] = [-HALF[0] - gap, HALF[0] + 0.11];
  const stop = (from - face - 0.1) / speed;
  const comes = door(top, from, -speed);
  return {
    middle: face - thick / 2,
    blocks: [
      { size: [thick, top ? 24 : 5], path: still(face - thick / 2, top ? 0 : 2.5), fixed: true },
      { ...comes, path: (seconds) => comes.path(Math.min(seconds, stop)) },
      ...(top ? [] : [floor(length)]),
    ],
    heroes: [hero],
    secs: Math.max((from + 1) / speed, stop + 0.5),
  };
}

/** How many crushed runs of a view end a frame with the hero past the middle of the wall. */
async function behind(
  top: boolean,
  length: number,
  rates: readonly number[],
  loops: readonly boolean[],
) {
  // Stands, walks into the door and, in top view, goes along it too.
  const walks: readonly Point[] = top
    ? [
        [0, 0],
        [2, 0],
        [2, 2],
      ]
    : [
        [0, 0],
        [2, 0],
      ];
  let [runs, count] = [0, 0];
  for (const hz of rates) {
    for (const speed of SPEEDS) {
      for (const gravity of loops) {
        const cases: (Run & { middle: number })[] = [];
        for (const shape of SHAPES) {
          for (const thick of [0.1, 0.2]) {
            for (const gap of [0, 0.02, 0.05, 0.1, 0.2, 0.3]) {
              for (const walk of walks) {
                const hero = stand(top, { shape, gravity, walk });
                const name = `${hz} ${speed} ${shape} ${gravity} ${thick} ${gap} ${walk.join()}`;
                cases.push({ name, ...crush({ top, length, speed }, [thick, gap], hero) });
              }
            }
          }
        }
        const played = await play(hz, top, cases);
        runs += played.length;
        count += played.filter(({ frames }, i) => {
          const middle = cases[i]?.middle ?? Infinity;
          return frames.some(({ heroes }) => !((heroes[0]?.[0] ?? -Infinity) >= middle));
        }).length;
      }
    }
  }
  return { runs, behind: count };
}

describe("a 2D hero by a kinematic body", () => {
  it.each(RATE_SPEEDS)(
    "side view, a door never goes through, %i fps, %s m/s",
    async (hz, speed) => {
      const plays = [
        { toward: "still", walk: 0, jump: false },
        { toward: "into", walk: 2, jump: false },
        { toward: "away", walk: -speed / 2, jump: false },
        { toward: "jump", walk: 0, jump: true },
      ];
      const runs: Run[] = [];
      for (const shape of SHAPES) {
        for (const gravity of LOOPS) {
          for (const { toward, walk, jump } of plays) {
            for (const room of [0.01, 0.2, 0.41]) {
              const reach = HALF[0] + 0.1 + room;
              runs.push({
                name: `${hz} ${speed} ${shape} ${gravity} ${toward} ${room}`,
                blocks: [floor(), door(false, reach, -speed)],
                heroes: [stand(false, { shape, gravity, jump, walk: [walk, 0] })],
                secs: (reach + 1) / (speed + Math.min(walk, 0)),
              });
            }
          }
        }
      }
      const through = tally(await play(hz, false, runs), ({ frames }) =>
        frames.some(({ heroes, blocks }) => !((blocks[1]?.[0] ?? 0) > (heroes[0]?.[0] ?? 0))),
      );
      expect(through).toEqual(none(48));
    },
  );

  it("top view, a door never goes through", async () => {
    const all: (Played & { from: Point })[] = [];
    const sides: readonly Point[] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const hz of RATES) {
      for (const speed of SPEEDS) {
        const runs: (Run & { from: Point })[] = [];
        for (const shape of SHAPES) {
          for (const from of sides) {
            for (const along of [0, 2, -2, 3, -3]) {
              const [ax, ay] = from;
              const reach = (ay === 0 ? HALF[0] : HALF[1]) + 0.3;
              runs.push({
                name: `${hz} ${speed} ${shape} from ${from.join()} along ${along}`,
                from,
                blocks: [
                  {
                    size: ay === 0 ? [0.2, 24] : [24, 0.2],
                    path: line([ax * reach, ay * reach], [-ax * speed, -ay * speed]),
                  },
                ],
                heroes: [stand(true, { shape, walk: [ay * along, ax * along] })],
                secs: (reach + 1) / speed,
              });
            }
          }
        }
        const played = await play(hz, true, runs);
        all.push(...played.map((one, i) => ({ ...one, from: runs[i]?.from ?? [0, 0] })));
      }
    }
    const through = all.filter(({ frames, from: [ax, ay] }) =>
      frames.some(({ heroes, blocks }) => {
        const [hero, at] = [heroes[0], blocks[0]];
        return !(hero && at && (at[0] - hero[0]) * ax + (at[1] - hero[1]) * ay > 0);
      }),
    );
    expect([all.length, through.length, through[0]?.run.name]).toEqual([320, 0, undefined]);
  });

  /**
   * 2,112 runs: the side views split by rate and loop, to stay well under the time limit. A test
   * keeps all four speeds: at several speeds no run ends behind without the push. The same runs on
   * the WASM of `01dae7f54`, before the push, end behind: side view 133 of 768 with a floor of 80 m
   * and 143 of 768 with a floor of 160 m, top view 136 of 576.
   */
  describe("crushed on a thin wall, never behind", () => {
    it.each(RATE_LOOPS)("side view, %i fps, gravity loop %s", async (hz, gravity) => {
      expect(await behind(false, 80, [hz], [gravity])).toEqual({ runs: 192, behind: 0 });
    });

    it.each(RATE_LOOPS)(
      "side view, a floor twice as long, %i fps, gravity loop %s",
      async (hz, gravity) => {
        expect(await behind(false, 160, [hz], [gravity])).toEqual({ runs: 192, behind: 0 });
      },
    );

    it("top view", async () => {
      expect(await behind(true, 0, RATES, [false])).toEqual({ runs: 576, behind: 0 });
    });
  });

  it("a still or leaving door does not push", async () => {
    const all: (Played & { far: number })[] = [];
    for (const hz of RATES) {
      for (const { top, gravity } of VIEWS) {
        const ground = top ? [] : [floor()];
        const run = (name: string, hero: HeroSpec, blocks: readonly BlockSpec[]): Run => ({
          name: `${hz} ${top} ${gravity} ${name}`,
          blocks: [...ground, ...blocks],
          heroes: [hero],
          secs: 1,
        });
        const resting: Run[] = [];
        const box: Run[] = [];
        const leaving: Run[] = [];
        const empty: Run[] = [];
        for (const shape of SHAPES) {
          for (const room of [0.01, 0.2]) {
            const reach = HALF[0] + 0.1 + room;
            const hero = (walk: number) => stand(top, { shape, gravity, walk: [walk, 0] });
            for (const walk of [0, 2, -2]) {
              const name = `still door ${shape} ${room} walks ${walk}`;
              const at = door(top, reach, 0);
              resting.push(run(name, hero(walk), [at]));
              box.push(run(name, hero(walk), [{ ...at, fixed: true }]));
            }
            for (const speed of SPEEDS) {
              // Still, away from the door, and after it slower than it leaves.
              for (const walk of [0, -2, speed / 2]) {
                const name = `door leaves at ${speed} ${shape} ${room} walks ${walk}`;
                // A door leaves a frame after the hero starts: the one that follows it starts 0.1 m
                // farther, else the door still blocks its first step.
                const at = door(top, walk > 0 ? reach + 0.1 : reach, speed);
                leaving.push(run(name, hero(walk), [at]));
                empty.push(run(name, hero(walk), []));
              }
            }
          }
        }
        all.push(...(await moved(hz, top, resting, box)));
        all.push(...(await moved(hz, top, leaving, empty)));
      }
    }
    expect(tally(all, ({ far }) => !(far <= 0.001))).toEqual(none(360));
  });

  it.each(RATES)("a one-way platform does not push, %i fps", async (hz) => {
    const all: (Played & { far: number })[] = [];
    for (const gravity of LOOPS) {
      const platforms: Run[] = [];
      const empty: Run[] = [];
      for (const shape of SHAPES) {
        for (const speed of SPEEDS) {
          for (const walk of [0, 2, -2]) {
            const hero = stand(false, { shape, gravity, walk: [walk, 0] });
            // The one from above stops in the hero's legs. One that goes down through the floor
            // moves the hero a few mm for a frame, with or without the push.
            const ways = [
              { from: "side", path: line([1, 0.5], [-speed, 0]), w: 1, secs: 2 / speed },
              { from: "above", path: line([0, 1.7], [0, -speed]), w: 2, secs: 2.2 / speed },
            ];
            for (const { from, path, w, secs } of ways) {
              const name = `${hz} ${gravity} ${shape} ${speed} walks ${walk} from ${from}`;
              const platform: BlockSpec = {
                size: [w, 0.2],
                path: from === "side" ? path : (seconds) => path(Math.min(seconds, 1.5 / speed)),
                oneWay: true,
              };
              platforms.push({ name, blocks: [floor(), platform], heroes: [hero], secs });
              empty.push({ name, blocks: [floor()], heroes: [hero], secs });
            }
          }
        }
      }
      all.push(...(await moved(hz, false, platforms, empty)));
    }
    expect(tally(all, ({ far }) => !(far <= 0.001))).toEqual(none(96));
  });

  it("a sensor or an excluded door does not push", async () => {
    const all: (Played & { far: number })[] = [];
    for (const hz of RATES) {
      for (const { top, gravity } of VIEWS) {
        const ground = top ? [] : [floor()];
        const doors: Run[] = [];
        const empty: Run[] = [];
        for (const shape of SHAPES) {
          for (const speed of SPEEDS) {
            for (const walk of [0, 2, -2]) {
              const reach = HALF[0] + 0.11;
              const hero = stand(top, { shape, gravity, walk: [walk, 0] });
              for (const kind of [{ sensor: true }, { excluded: true }]) {
                const name = `${hz} ${top} ${gravity} ${shape} ${speed} walks ${walk} ${Object.keys(kind)}`;
                const coming = { ...door(top, reach, -speed), ...kind };
                const secs = (reach + 1) / speed;
                doors.push({ name, blocks: [...ground, coming], heroes: [hero], secs });
                empty.push({ name, blocks: ground, heroes: [hero], secs });
              }
            }
          }
        }
        all.push(...(await moved(hz, top, doors, empty)));
      }
    }
    expect(tally(all, ({ far }) => !(far <= 0.001))).toEqual(none(288));
  });

  it("onMeet tells the pushing door once", async () => {
    const all: (Played & { side: number; second: number })[] = [];
    for (const hz of RATES) {
      for (const speed of SPEEDS) {
        const runs: (Run & { side: number })[] = [];
        for (const shape of SHAPES) {
          for (const gravity of LOOPS) {
            for (const side of [1, -1]) {
              // It stands by the door, or falls along it.
              for (const height of [REST, 6]) {
                const reach = HALF[0] + 0.3;
                // 1 m in, 1 m back out, then 2 m in: two meetings.
                const way = (run: number) => (run < 1 ? run : run < 2 ? 2 - run : run - 2);
                runs.push({
                  name: `${hz} ${speed} ${shape} ${gravity} side ${side} from ${height}`,
                  side,
                  blocks: [
                    floor(),
                    {
                      size: [0.2, 10],
                      path: (seconds) => [side * (reach - way(seconds * speed)), 5.05],
                    },
                  ],
                  heroes: [{ shape, gravity, at: [0, height], listens: true }],
                  secs: 4 / speed,
                });
              }
            }
          }
        }
        const played = await play(hz, false, runs);
        // The first move of the second meeting comes after the door turned back in.
        const second = (2 / speed) * hz;
        all.push(...played.map((one, i) => ({ ...one, side: runs[i]?.side ?? 0, second })));
      }
    }
    const wrong = all.flatMap(({ run, side, second, frames, heroes, blocks }) => {
      const told = (heroes[0]?.met ?? []).filter(([other]) => other === blocks[1]);
      const normals = told.map(([, { normalX, normalY }]) => [
        Math.round(normalX * 1000) / 1000,
        Math.round(normalY * 1000) / 1000 + 0,
      ]);
      const sided =
        normals.length === 2 && normals.every(([x, y]) => x === -side && Math.abs(y ?? 1) <= 0.01);
      // The moves that pushed: the place a move gives is read a frame later.
      const pushes = frames.flatMap(({ heroes: [at] }, move) => {
        const before = frames[move - 1]?.heroes[0];
        return at && before && Math.abs(at[0] - before[0]) > 1e-4 ? [move] : [];
      });
      // Told by the move that first pushes, or by the one before, when the door was against it.
      const starts = [pushes[0], pushes.find((move) => move >= second)];
      const late = starts.map((push, i) => (push ?? NaN) - (told[i]?.[2] ?? NaN));
      return sided && late.every((by) => by === 0 || by === 1) ? [] : [[run.name, normals, late]];
    });
    expect([all.length, wrong.length, wrong[0]]).toEqual([128, 0, undefined]);
  });

  it("a hero moved by move does not push another", async () => {
    const all: (Played & { reach: number })[] = [];
    for (const hz of RATES) {
      for (const { top, gravity } of VIEWS) {
        const cases: (Run & { reach: number })[] = [];
        for (const shape of SHAPES) {
          for (const speed of SPEEDS) {
            // In top view, from +x and from -y: a still hero snaps to a body on its +y side, with
            // or without the push.
            for (const [ax, ay] of top
              ? ([
                  [1, 0],
                  [0, -1],
                ] as const)
              : ([[1, 0]] as const)) {
              const reach = 2 * (ay === 0 ? HALF[0] : HALF[1]);
              const hero = stand(top, { shape, gravity });
              const walker: HeroSpec = {
                shape,
                gravity,
                at: [hero.at[0] + ax * (reach + 0.4), hero.at[1] + ay * (reach + 0.4)],
                walk: [-ax * speed, -ay * speed],
              };
              cases.push({
                name: `${hz} ${top} ${gravity} ${shape} ${speed} from ${ax},${ay}`,
                reach,
                blocks: top ? [] : [floor()],
                heroes: [hero, walker],
                secs: 0.4 / speed + 0.5,
              });
            }
          }
        }
        const played = await play(hz, top, cases);
        all.push(...played.map((one, i) => ({ ...one, reach: cases[i]?.reach ?? 0 })));
      }
    }
    const wrong = all.flatMap(({ run, reach, frames }) => {
      const start = run.heroes[0]?.at ?? [0, 0];
      const [mine, walker] = frames.at(-1)?.heroes ?? [];
      const far = Math.max(
        ...frames.map(({ heroes: [at] }) =>
          at ? Math.hypot(at[0] - start[0], at[1] - start[1]) : Infinity,
        ),
      );
      // The walker is against it, a gap away.
      const near = mine && walker ? Math.hypot(walker[0] - mine[0], walker[1] - mine[1]) : 0;
      return far <= 0.001 && Math.abs(near - reach) < 0.03 ? [] : [[run.name, far, near]];
    });
    expect([all.length, wrong.length, wrong[0]]).toEqual([64, 0, undefined]);
  });

  it("a walking enemy pushes the hero", async () => {
    const all: Played[] = [];
    for (const hz of RATES) {
      for (const speed of [1, 2, 3]) {
        const runs: Run[] = [];
        for (const shape of SHAPES) {
          for (const gravity of LOOPS) {
            const reach = HALF[0] + 0.4 + 0.2;
            runs.push({
              name: `${hz} ${speed} ${shape} ${gravity}`,
              blocks: [floor(), { size: [0.8, 0.8], path: line([reach, 0.41], [-speed, 0]) }],
              heroes: [stand(false, { shape, gravity })],
              secs: (reach + 1) / speed,
            });
          }
        }
        all.push(...(await play(hz, false, runs)));
      }
    }
    const wrong = tally(all, ({ frames }) => {
      const pushed = (frames.at(-1)?.heroes[0]?.[0] ?? 0) < -0.5;
      const ahead = frames.every(
        ({ heroes, blocks }) => (blocks[1]?.[0] ?? 0) > (heroes[0]?.[0] ?? 0),
      );
      return !(pushed && ahead);
    });
    expect(wrong).toEqual(none(24));
  });
});
