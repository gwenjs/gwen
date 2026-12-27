/**
 * The pace of a built 2D physics game, on a screen of the test: `requestAnimationFrame` and
 * `performance.now` are replaced before the generated entry runs.
 */
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type { Drawn } from "../fixtures/screen-rate-app/src/globals";

interface Run {
  /** Renders made by each screen picture. */
  readonly renders: number[];
  readonly drawn: Drawn[];
}

declare global {
  var __screen: {
    /** Frame callbacks waiting for the next picture. */
    scheduled(): number;
    /** Time with no picture. */
    skip(ms: number): void;
    run(hz: number, pictures: number): Promise<Run>;
  };
}

/** Runs in the page, before its scripts. Picture n of a run is `n * 1000 / hz` after its start. */
function simulateScreen(): void {
  let now = 0;
  let handles = 0;
  const waiting = new Map<number, (at: number) => unknown>();
  performance.now = () => now;
  window.requestAnimationFrame = (callback) => {
    waiting.set(++handles, callback);
    return handles;
  };
  window.cancelAnimationFrame = (handle) => void waiting.delete(handle);
  globalThis.__screen = {
    scheduled: () => waiting.size,
    skip: (ms) => void (now += ms),
    async run(hz, pictures) {
      const drawn = globalThis.__rate?.drawn ?? [];
      const renders: number[] = [];
      const from = now;
      for (let n = 1; n <= pictures; n++) {
        now = from + (n * 1000) / hz;
        const due = [...waiting.values()];
        waiting.clear();
        const before = drawn.length;
        for (const callback of due) await callback(now);
        renders.push(drawn.length - before);
      }
      return { renders, drawn: drawn.splice(0) };
    },
  };
}

/** One build per `engine` config, shared by the tests. */
const apps = new Map<string, Promise<App>>();

test.beforeEach(({ page }) => page.addInitScript(simulateScreen));

test.afterAll(async () => {
  const opened = [...apps.values()];
  apps.clear();
  for (const app of opened) await (await app).close();
});

/** Loads the built game whose config writes `engine`, or nothing, and waits for its loop. */
async function open(page: Page, engine?: object): Promise<void> {
  const key = JSON.stringify(engine) ?? "";
  let app = apps.get(key);
  if (app === undefined) {
    app = openApp({
      fixture: "screen-rate-app",
      modules: ["@gwenjs/physics2d", "@gwenjs/camera-core"],
      built: true,
      files: key ? { "src/options.ts": `export const options = { engine: ${key} };\n` } : {},
    });
    apps.set(key, app);
  }
  await page.goto((await app).url);
  await expect
    .poll(() =>
      page.evaluate(() => globalThis.__rate !== undefined && globalThis.__screen.scheduled() > 0),
    )
    .toBe(true);
}

/** `pictures` pictures of a screen at `hz`. */
const run = (page: Page, hz: number, pictures: number): Promise<Run> =>
  page.evaluate(([rate, count]) => globalThis.__screen.run(rate, count), [hz, pictures] as const);

const bodyX = (page: Page): Promise<number> =>
  page.evaluate(() => globalThis.__rate?.body() ?? Number.NaN);

const stepsOf = (drawn: readonly Drawn[]): number[] => drawn.flatMap((one) => one.steps);

const allOf = (steps: readonly number[], dt: number): boolean =>
  steps.every((step) => Math.abs(step - dt) < 1e-9);

/** `[]` when `got` is within `margin` of `wanted`, else one row that says what is off. */
const off = (row: string, got: number, wanted: number, margin = wanted * 0.01): string[] =>
  Math.abs(got - wanted) <= margin ? [] : [`${row}: ${got}, wanted ${wanted}`];

const SCREENS = [60, 75, 90, 100, 120, 144, 165, 240];
/** Units per second of the runner. */
const SPEED = 120;

test("built: one draw per picture, 60 steps a second, 60 to 240 Hz", async ({ page }) => {
  test.setTimeout(90_000);
  const rows: string[] = [];
  for (const hz of SCREENS) {
    await open(page);
    const { renders, drawn } = await run(page, hz, hz * 10);
    const steps = stepsOf(drawn);
    const uneven = renders.filter((made) => made !== 1).length;
    rows.push(
      ...off(`${hz} Hz pictures without exactly one draw`, uneven, 0),
      // The last step of the tenth second may wait for the next picture.
      ...(steps.length === 599 || steps.length === 600 ? [] : [`${hz} Hz steps: ${steps.length}`]),
      ...(allOf(steps, 1 / 60) ? [] : [`${hz} Hz: a step of another length`]),
    );
  }
  expect(rows).toEqual([]);
});

test("built: 144 Hz, one second: 144 pictures and 60 steps", async ({ page }) => {
  await open(page);
  const { renders, drawn } = await run(page, 144, 144);
  expect(renders).toEqual(Array(144).fill(1));
  expect(stepsOf(drawn)).toHaveLength(60);
});

test("built: pose and camera move evenly at 75 and 144 Hz", async ({ page }) => {
  const rows: string[] = [];
  for (const hz of [75, 144]) {
    await open(page);
    const start = (await run(page, hz, hz * 2)).drawn.slice(-1);
    const steady = [...start, ...(await run(page, hz, hz)).drawn];
    expect(steady).toHaveLength(hz + 1);
    steady.slice(1).forEach((now, i) => {
      const last = steady[i];
      // 1 %: the rounding of an `f32` is far below, a picture frozen or doubled far above.
      rows.push(
        ...off(`${hz} Hz pose move ${i}`, now.pose - (last?.pose ?? Number.NaN), SPEED / hz),
        ...off(`${hz} Hz camera move ${i}`, now.camera - (last?.camera ?? Number.NaN), SPEED / hz),
      );
    });
  }
  expect(rows).toEqual([]);
});

test("built: targetFPS 30 and 60 give the average asked", async ({ page }) => {
  test.setTimeout(180_000);
  const rows: string[] = [];
  for (const targetFPS of [30, 60]) {
    for (const physicsHz of [undefined, 60, 0]) {
      for (const hz of [30, ...SCREENS].filter((screen) => screen >= targetFPS)) {
        await open(page, { targetFPS, physicsHz });
        const { drawn } = await run(page, hz, hz * 10);
        const name = `${hz} Hz, targetFPS ${targetFPS}, physicsHz ${physicsHz ?? "unwritten"}`;
        rows.push(...off(`${name}: pictures`, drawn.length, targetFPS * 10));
        if (physicsHz !== 0) rows.push(...off(`${name}: steps`, stepsOf(drawn).length, 600));
        else if (drawn.some((one) => one.steps.length !== 1)) {
          rows.push(`${name}: a picture without exactly one update`);
        }
      }
    }
  }
  expect(rows).toEqual([]);
});

test("built: 75 Hz, targetFPS 60, ten seconds: 600 within 6", async ({ page }) => {
  await open(page, { targetFPS: 60 });
  const { drawn } = await run(page, 75, 750);
  expect([
    ...off("pictures", drawn.length, 600, 6),
    ...off("steps", stepsOf(drawn).length, 600, 6),
  ]).toEqual([]);
});

test("built: physicsHz 0, one update per picture with its time", async ({ page }) => {
  const rows: string[] = [];
  for (const hz of [60, 75, 144, 240]) {
    await open(page, { physicsHz: 0 });
    const { renders, drawn } = await run(page, hz, hz * 2);
    const uneven = renders.filter((made) => made !== 1).length;
    const other = drawn.filter((one) => one.steps.length !== 1 || !allOf(one.steps, 1 / hz));
    rows.push(
      ...off(`${hz} Hz pictures without exactly one draw`, uneven, 0),
      ...off(`${hz} Hz pictures without one update of their time`, other.length, 0),
    );
  }
  expect(rows).toEqual([]);
});

test("built: physicsHz 120, 120 steps a second", async ({ page }) => {
  const rows: string[] = [];
  for (const hz of [60, 144]) {
    await open(page, { physicsHz: 120 });
    const steps = stepsOf((await run(page, hz, hz * 10)).drawn);
    rows.push(
      ...off(`${hz} Hz steps`, steps.length, 1200),
      ...(allOf(steps, 1 / 120) ? [] : [`${hz} Hz: a step of another length`]),
    );
  }
  expect(rows).toEqual([]);
});

/** A 60 Hz game in motion for 2 s, and where its body is. */
async function moving(page: Page): Promise<number> {
  await open(page);
  await run(page, 60, 120);
  return bodyX(page);
}

/** The two pictures after a gap, the first one `1 / hz` after it, then 10 s more. */
async function after(page: Page, hz = 60) {
  const first = stepsOf((await run(page, hz, 1)).drawn);
  const moved = await bodyX(page);
  const next = stepsOf((await run(page, 60, 1)).drawn);
  const later = stepsOf((await run(page, 60, 600)).drawn);
  expect(allOf([...first, ...next, ...later], 1 / 60)).toBe(true);
  expect(off("steps in the 10 s after", later.length, 600)).toEqual([]);
  return { first: first.length, next: next.length, moved };
}

test("built: a 500 ms picture runs no burst", async ({ page }) => {
  const before = await moving(page);

  // One picture of a 2 Hz screen.
  const { first, next, moved } = await after(page, 2);

  expect(first).toBeLessThanOrEqual(4);
  expect(next).toBeLessThanOrEqual(2);
  // 4 steps, and the rounding of an `f32`.
  expect(moved - before).toBeLessThanOrEqual((4 * SPEED * 1.01) / 60);
});

/** Hides or shows the document, as a browser does when its tab changes. */
const setHidden = (page: Page, hidden: boolean): Promise<void> =>
  page.evaluate((away) => {
    const state = away ? "hidden" : "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    Object.defineProperty(document, "hidden", { configurable: true, value: away });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

test("built: 10 s hidden runs no burst", async ({ page }) => {
  const before = await moving(page);

  await setHidden(page, true);
  await page.evaluate(() => globalThis.__screen.skip(10_000));
  await setHidden(page, false);
  const { first, next, moved } = await after(page);

  expect(first).toBe(0);
  expect(moved).toBe(before);
  expect(next).toBeLessThanOrEqual(2);
});

test("built: a 10 s pause runs no burst", async ({ page }) => {
  const before = await moving(page);

  await page.evaluate(() => globalThis.__rate?.hold());
  const held = await run(page, 60, 600);
  expect(held.drawn).toHaveLength(600);
  expect(stepsOf(held.drawn)).toEqual([]);
  expect(await bodyX(page)).toBe(before);
  await page.evaluate(() => globalThis.__rate?.release());
  const { first, next } = await after(page);

  expect(first).toBeLessThanOrEqual(4);
  expect(next).toBeLessThanOrEqual(2);
});
