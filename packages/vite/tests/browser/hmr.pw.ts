import { expect, test, type Page } from "@playwright/test";
import { consoleLines, countLoads, loads, openApp, waitFrames, type App } from "./support";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function boot(page: Page, opened: App): Promise<string[]> {
  await countLoads(page);
  const lines = consoleLines(page);
  await page.goto(opened.url);
  await waitFrames(page);
  expect(await loads(page)).toBe(1);
  return lines;
}

function requireNumber(value: number | undefined, label: string): number {
  if (typeof value !== "number") throw new Error(`${label} is absent`);
  return value;
}

test("editing a system keeps entity ids, runtime component values and the active scene without a page load", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  await page.evaluate(() => {
    window.__mark = "alive";
  });
  // Many frames first: a swap that resets the counter to 0 must land below this value.
  await waitFrames(page, 120);
  const markerId = await page.evaluate(() => globalThis.__markerId);
  const scoreBefore = requireNumber(await page.evaluate(() => globalThis.__score0), "score");
  if (typeof markerId !== "string") throw new Error("marker id is absent");
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v2");
  // The swapped system must tick again: wait for engine frames after the swap, not for time.
  const frameAtSwap = await page.evaluate(() => window.__hmrProbe?.snapshot().frameCount ?? 0);
  const scoreAtSwap = requireNumber(await page.evaluate(() => globalThis.__score0), "score");
  await waitFrames(page, frameAtSwap + 20);
  // Soft: one failing check does not hide the others (a reload resets the counter and `__mark`).
  expect.soft(await loads(page)).toBe(1);
  expect.soft(await page.evaluate(() => window.__mark)).toBe("alive");
  expect.soft(await page.evaluate(() => globalThis.__markerId)).toBe(markerId);
  const scoreAfter = requireNumber(await page.evaluate(() => globalThis.__score0), "score");
  // Above the pre-swap value (a reset to 0 fails) and still growing (a frozen system fails).
  expect.soft(scoreAfter).toBeGreaterThan(scoreBefore);
  expect.soft(scoreAfter).toBeGreaterThan(scoreAtSwap);
  expect.soft(await page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("menu");
  expect(lines.some((line) => line.includes("applied system CounterSystem"))).toBe(true);
  await expect
    .poll(
      () => app?.terminal.some((line) => line.includes("applied system CounterSystem")) ?? false,
    )
    .toBe(true);
});

test("the applied line lists closure state as reset", async ({ page }) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect
    .poll(() => lines.find((line) => line.startsWith("[GWEN HMR] applied system CounterSystem")))
    .toBeTruthy();
  const line = lines.find((item) => item.startsWith("[GWEN HMR] applied system CounterSystem"));
  expect(line?.endsWith("reset: closure state")).toBe(true);
  expect(await loads(page)).toBe(1);
});
