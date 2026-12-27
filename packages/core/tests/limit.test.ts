/**
 * @file `targetFPS` as a limit of the pictures, in the two `start()` loops.
 * A real engine runs on a screen of the test: `requestAnimationFrame` and `performance.now`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GwenConfigError } from "@gwenjs/schema";
import type { GwenLogEntry } from "@gwenjs/schema";
import { createEngine } from "../src/node.js";
import type { GwenEngine } from "../src/engine/types/engine.js";
import type { GwenEngineOptions } from "../src/engine/engine-types.js";

const INTERVAL_60 = 1000 / 60;
/** The tolerance of the limit for the jitter of the screen clock, in ms. */
const JITTER = 0.5;
const SCREENS = [50, 60, 75, 90, 100, 120, 144, 165, 240];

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
    for (const engine of opened.splice(0)) await close(engine);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

async function close(engine: GwenEngine): Promise<void> {
  if (engine.state === "running") await engine.stop();
}

async function make(options?: GwenEngineOptions): Promise<GwenEngine> {
  const made = createEngine(options);
  await expect(made).resolves.toBeDefined();
  const engine = await made;
  opened.push(engine);
  return engine;
}

/** One screen picture at `now`. */
async function screen(now: number): Promise<void> {
  clock = now;
  const due = waiting;
  waiting = [];
  for (const callback of due) await callback(now);
}

/** Ten seconds of a screen at `hz`. */
async function tenSeconds(hz: number): Promise<void> {
  for (let n = 1; n <= hz * 10; n++) await screen((n * 1000) / hz);
}

interface Seen {
  pictures: number;
  updates: number;
  dt: number;
}

function watch(engine: GwenEngine): Seen {
  const seen: Seen = { pictures: 0, updates: 0, dt: 0 };
  engine.hooks.hook("engine:render", () => {
    seen.pictures++;
  });
  engine.hooks.hook("engine:update", (dt) => {
    seen.updates++;
    seen.dt += dt;
  });
  return seen;
}

/** A started engine, from clock 0, played on the screen by `play`, then stopped. */
async function run(options: GwenEngineOptions, play: () => Promise<void>): Promise<Seen> {
  waiting = [];
  clock = 0;
  const engine = await make(options);
  const seen = watch(engine);
  await engine.start();
  await play();
  await close(engine);
  return seen;
}

/** Every screen and both limits. Returns the rows off by more than 1 %. */
async function offEveryScreen(physicsHz: number): Promise<object[]> {
  const off: object[] = [];
  for (const targetFPS of [30, 60]) {
    for (const hz of SCREENS) {
      const { pictures } = await run({ targetFPS, physicsHz }, () => tenSeconds(hz));
      const wanted = Math.min(targetFPS, hz) * 10;
      if (Math.abs(pictures - wanted) > wanted * 0.01) off.push({ targetFPS, hz, pictures });
    }
  }
  return off;
}

/**
 * A 240 Hz screen at `targetFPS: 60`. Right after a picture, one frame lasts `longMs`.
 * Returns the picture times, and the index of the picture that ends the long frame.
 */
async function longFrame(physicsHz: number, longMs: number) {
  const times: number[] = [];
  let first = -1;
  waiting = [];
  clock = 0;
  const engine = await make({ targetFPS: 60, physicsHz });
  engine.hooks.hook("engine:render", () => {
    times.push(clock);
  });
  await engine.start();
  let now = 0;
  while (now < 2500) {
    const before = times.length;
    await screen(now);
    const jump = first < 0 && now >= 500 && times.length > before;
    if (jump) first = times.length;
    now += jump ? longMs : 1000 / 240;
  }
  await close(engine);
  return { times, first };
}

/** The pairs from `first` on that are `step` pictures apart and closer than one interval. */
function tooClose(times: number[], first: number, step: number): object[] {
  const close: object[] = [];
  for (let i = first; i + step < times.length; i++) {
    const gap = (times[i + step] ?? 0) - (times[i] ?? 0);
    if (gap < INTERVAL_60 - JITTER) close.push({ at: times[i], gap });
  }
  return close;
}

describe("the targetFPS limit of start()", () => {
  it("variable loop, every screen", async () => {
    expect(await offEveryScreen(0)).toEqual([]);

    // Two engines on one screen: each keeps its own time.
    const slow = await make({ targetFPS: 30 });
    const fast = await make({ targetFPS: 60 });
    waiting = [];
    clock = 0;
    const slowSeen = watch(slow);
    const fastSeen = watch(fast);
    await slow.start();
    await fast.start();
    await tenSeconds(144);
    expect(Math.abs(slowSeen.pictures - 300)).toBeLessThanOrEqual(3);
    expect(Math.abs(fastSeen.pictures - 600)).toBeLessThanOrEqual(6);
  });

  it("fixed loop, every screen", async () => {
    expect(await offEveryScreen(60)).toEqual([]);
  });

  it("75 Hz gives 600 in ten seconds", async () => {
    for (const physicsHz of [0, 60]) {
      const { pictures } = await run({ targetFPS: 60, physicsHz }, () => tenSeconds(75));
      expect(Math.abs(pictures - 600), `physicsHz ${physicsHz}: ${pictures}`).toBeLessThanOrEqual(
        6,
      );
    }
  });

  it("draws the first picture at once", async () => {
    for (const targetFPS of [30, 60]) {
      for (const physicsHz of [0, 60]) {
        const row = `targetFPS ${targetFPS}, physicsHz ${physicsHz}`;
        waiting = [];
        clock = 0;
        const engine = await make({ targetFPS, physicsHz });
        const seen = watch(engine);
        await engine.start();
        await screen(5);
        expect(seen.pictures, row).toBe(1);
        for (let n = 1; n <= 1440; n++) await screen(5 + (n * 1000) / 144);
        const off = Math.abs(seen.pictures - 1 - targetFPS * 10);
        expect(off, row).toBeLessThanOrEqual(targetFPS * 10 * 0.01);
        await close(engine);
      }
    }
  });

  it("skipped time is kept", async () => {
    const seen = await run({ targetFPS: 60 }, () => tenSeconds(144));
    expect(Math.abs(seen.pictures - 600)).toBeLessThanOrEqual(6);
    expect(Math.abs(seen.dt - 10)).toBeLessThanOrEqual(0.1);
  });

  it("60 steps under a limit", async () => {
    const seen = await run({ targetFPS: 60, physicsHz: 60 }, () => tenSeconds(144));
    expect(Math.abs(seen.pictures - 600)).toBeLessThanOrEqual(6);
    expect(Math.abs(seen.updates - 600)).toBeLessThanOrEqual(6);
  });

  it("jittering screen", async () => {
    for (const physicsHz of [0, 60]) {
      for (const sign of [1, -1]) {
        const { pictures } = await run({ targetFPS: 60, physicsHz }, async () => {
          for (let n = 1; n <= 600; n++) {
            await screen(n * INTERVAL_60 + (n % 2 === 1 ? sign : -sign));
          }
        });
        const row = `physicsHz ${physicsHz}, sign ${sign}: ${pictures}`;
        expect(Math.abs(pictures - 600), row).toBeLessThanOrEqual(6);
      }
    }
  });

  it("no catch-up after 500 ms", async () => {
    for (const physicsHz of [0, 60]) {
      const { times, first } = await longFrame(physicsHz, 500);
      expect(times.length - first).toBeGreaterThan(60);
      expect(tooClose(times, first, 1), `physicsHz ${physicsHz}`).toEqual([]);
    }
  });

  it("debt stops at one interval", async () => {
    for (const physicsHz of [0, 60]) {
      const { times, first } = await longFrame(physicsHz, 45);
      expect(times.length - first).toBeGreaterThan(60);
      expect(tooClose(times, first, 2), `physicsHz ${physicsHz}`).toEqual([]);
    }
  });

  it("0 draws every screen picture", async () => {
    for (const physicsHz of [0, 60]) {
      const { pictures } = await run({ targetFPS: 0, physicsHz }, () => tenSeconds(144));
      expect(pictures, `physicsHz ${physicsHz}`).toBe(1440);
    }
  });

  it("default follows physicsHz", async () => {
    expect((await make()).targetFPS).toBe(60);
    expect((await make({ physicsHz: 0 })).targetFPS).toBe(60);
    expect((await make({ physicsHz: 60 })).targetFPS).toBe(0);
    const { pictures } = await run({ physicsHz: 60 }, () => tenSeconds(144));
    expect(pictures).toBe(1440);
  });

  it("advance is not limited", async () => {
    const options = { targetFPS: 30, physicsHz: 60 };
    const scheduled = await run(options, () => tenSeconds(144));
    expect(Math.abs(scheduled.pictures - 300)).toBeLessThanOrEqual(3);

    const driven = await make(options);
    const seen = watch(driven);
    await driven.startExternal();
    for (let n = 0; n < 144; n++) await driven.advance(1 / 144);
    expect(seen.pictures).toBe(144);
  });

  it("frame range of createEngine", async () => {
    expect((await make({ targetFPS: 0 })).targetFPS).toBe(0);
    for (const targetFPS of [0.5, -1, 301]) {
      const refused = createEngine({ targetFPS });
      await expect(refused).rejects.toBeInstanceOf(GwenConfigError);
      await expect(refused).rejects.toMatchObject({
        code: "CORE:INVALID_CONFIG",
        hint: __GWEN_DEV__
          ? "Must be 0 (no limit) or between 1 and 300. Common values: 30, 60, 120."
          : undefined,
      });
    }
  });

  it("budget with no limit", async () => {
    expect((await make({ targetFPS: 0 })).getStats().budgetMs).toBe(1000 / 60);
    expect((await make({ targetFPS: 60 })).getStats().budgetMs).toBe(1000 / 60);
    expect((await make({ targetFPS: 30 })).getStats().budgetMs).toBe(1000 / 30);
  });

  it("phase warnings with no limit", async () => {
    const budgets: unknown[] = [];
    const engine = await make({
      targetFPS: 0,
      debug: true,
      logger: {
        providers: [
          {
            handle(entry: GwenLogEntry) {
              if (entry.level === "warn") budgets.push(entry.payload?.["budgetMs"]);
            },
          },
        ],
      },
    });
    await engine.advance(1 / 60);
    expect(budgets).toEqual([]);

    engine.hooks.hook("engine:update", () => {
      clock += 20;
    });
    await engine.advance(1 / 60);
    expect(budgets).toEqual(__GWEN_DEV__ ? ["16.67"] : []);
  });
});
