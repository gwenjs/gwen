/**
 * @file The pace of a game under the defaults of its config. The real resolver, then a real engine
 * with what it resolved, started on a screen of the test: `requestAnimationFrame` and
 * `performance.now`.
 */

import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRawGwenConfig, resolveGwenConfig, type ResolvedGwenConfig } from "@gwenjs/app/resolve";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { resolveConfigOf } from "./resolve-config";

/** The frame callbacks the engines asked for, until the next screen picture. */
let waiting: Array<(now: number) => unknown> = [];
let clock = 0;
const opened: GwenEngine[] = [];

beforeEach(() => {
  waiting = [];
  clock = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number =>
    waiting.push((now) => callback(now)),
  );
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});

afterEach(async () => {
  try {
    for (const engine of opened.splice(0)) await engine.stop();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

/** One screen picture, `ms` after the last one. */
async function screen(ms: number): Promise<void> {
  clock += ms;
  const due = waiting;
  waiting = [];
  for (const callback of due) await callback(clock);
}

/** Ten seconds of a screen at `hz`, each picture `jitter` ms late or early in turn. */
async function tenSeconds(hz: number, jitter = 0): Promise<void> {
  const from = clock;
  for (let n = 1; n <= hz * 10; n++) {
    const late = n % 2 === 1 ? jitter : -jitter;
    await screen(from + (n * 1000) / hz + late - clock);
  }
}

interface Game {
  /** The steps run by each picture drawn. */
  readonly pictures: number[];
  /** The `dt` of each step. */
  readonly steps: number[];
}

/** A started engine with the resolved `config`, alone on the screen. */
async function boot(config: ResolvedGwenConfig["engine"]): Promise<Game> {
  for (const engine of opened.splice(0)) await engine.stop();
  waiting = [];
  clock = 0;
  const engine = await createEngine({
    maxEntities: config.maxEntities,
    targetFPS: config.targetFPS,
    maxDeltaSeconds: config.maxDeltaSeconds,
    physicsHz: config.physicsHz,
    maxCatchupSteps: config.maxCatchupSteps,
    debug: config.debug,
  });
  opened.push(engine);
  const game: Game = { pictures: [], steps: [] };
  let since = 0;
  engine.hooks.hook("engine:update", (dt) => {
    since++;
    game.steps.push(dt);
  });
  engine.hooks.hook("engine:render", () => {
    game.pictures.push(since);
    since = 0;
  });
  await engine.start();
  return game;
}

/** A game whose config writes `engine`, through the resolver. */
async function game(engine: object = {}): Promise<Game> {
  return boot((await resolveConfigOf({ engine })).engine);
}

/** `[]` when `got` is within 1 % of `wanted`, else one row that says what is off. */
function off(row: string, got: number, wanted: number): string[] {
  return Math.abs(got - wanted) <= wanted * 0.01 ? [] : [`${row}: ${got}, wanted ${wanted}`];
}

/** Ten seconds of `engine` on each screen. Returns what is off the pictures and steps wanted. */
async function offEach(
  engine: object,
  screens: readonly number[],
  wanted: { pictures: (hz: number) => number; steps: number; dt: number; jitter?: number },
): Promise<string[]> {
  const rows: string[] = [];
  for (const hz of screens) {
    const run = await game(engine);
    await tenSeconds(hz, wanted.jitter);
    rows.push(
      ...off(`${hz} Hz pictures`, run.pictures.length, wanted.pictures(hz)),
      ...off(`${hz} Hz steps`, run.steps.length, wanted.steps),
      ...(run.steps.every((dt) => dt === wanted.dt) ? [] : [`${hz} Hz: a step of another length`]),
    );
  }
  return rows;
}

const everyPicture = (hz: number): number => hz * 10;

describe("the pace of a game", () => {
  it("default game on each screen", async () => {
    const wanted = { pictures: everyPicture, steps: 600, dt: 1 / 60 };
    expect(await offEach({}, [60, 75, 144, 20], wanted)).toEqual([]);
    // At 15 pictures a picture is 4 steps to the millisecond: with a real screen's jitter some
    // hold a 5th, which is dropped. One more step of catch-up keeps the game at 60.
    const slow = { ...wanted, steps: 525, jitter: 1 };
    expect(await offEach({}, [15], slow)).toEqual([]);
    expect(await offEach({ maxCatchupSteps: 5 }, [15], { ...slow, steps: 600 })).toEqual([]);
  });

  it("limit of 30 pictures", async () => {
    const wanted = { pictures: () => 300, steps: 600, dt: 1 / 60 };
    expect(await offEach({ targetFPS: 30 }, [60, 75, 144], wanted)).toEqual([]);
  });

  it("120 steps a second", async () => {
    const wanted = { pictures: everyPicture, steps: 1200, dt: 1 / 120 };
    expect(await offEach({ physicsHz: 120 }, [60, 20], wanted)).toEqual([]);
  });

  it("one update per picture", async () => {
    const run = await game({ physicsHz: 0 });
    await tenSeconds(144);
    expect(run.pictures.length).toBe(1440);
    expect(run.pictures.every((steps) => steps === 1)).toBe(true);
  });

  it("long frame, no burst", async () => {
    const run = await game();
    for (let n = 0; n < 60; n++) await screen(1000 / 60);
    const long = run.pictures.length;
    await screen(500);
    await screen(1000 / 60);
    expect(run.pictures[long]).toBe(4);
    expect(run.pictures[long + 1]).toBeLessThanOrEqual(2);
    expect(run.steps.every((dt) => dt === 1 / 60)).toBe(true);
    const before = run.steps.length;
    await tenSeconds(60);
    expect(off("steps after", run.steps.length - before, 600)).toEqual([]);
  });

  it("platformer game defaults", async () => {
    const dir = fileURLToPath(new URL("../../../examples/platformer-2d", import.meta.url));
    const { config } = await loadRawGwenConfig(dir);
    const written = Object.keys(config.engine ?? {});
    expect(written).not.toContain("targetFPS");
    expect(written).not.toContain("physicsHz");
    const { engine } = await resolveGwenConfig(dir);
    expect(engine).toMatchObject({ targetFPS: 0, physicsHz: 60, maxCatchupSteps: 4 });
    const run = await boot(engine);
    await tenSeconds(144);
    expect(off("steps", run.steps.length, 600)).toEqual([]);
    expect(run.pictures.length).toBe(1440);
  });
});
