import { expect, test, type Page } from "@playwright/test";
import { countLoads, loads, openApp, type App } from "./support";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** What the scene and the system wrote at their last run, and the two scores as they are now. */
const probe = (page: Page) =>
  page.evaluate(() => ({
    scene: globalThis.__storeScene,
    system: globalThis.__storeSystem,
    first: globalThis.__storeFirst,
    read: globalThis.__storeRead,
    run: globalThis.__storeStates?.run.score,
    level: globalThis.__storeStates?.level.score,
  }));

/** The app on screen, both scores at 5 and the first values the probes of the setups forgotten. */
async function scored(page: Page): Promise<App> {
  const opened = await openApp({ fixture: "store-hmr-app" });
  app = opened;
  await countLoads(page);
  await page.goto(opened.url);
  await expect.poll(async () => (await probe(page)).system).toBe("v1");
  await page.evaluate(() => {
    const states = globalThis.__storeStates;
    if (states === undefined) return;
    states.run.score = 5;
    states.level.score = 5;
    globalThis.__storeRead = undefined;
  });
  return opened;
}

const kept = { read: { run: 5, level: 5 }, run: 5, level: 5 };

test("a scene edit and a system edit keep both scores", async ({ page }) => {
  const opened = await scored(page);

  opened.edit("src/scenes/main.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => probe(page)).toMatchObject({ scene: "v2", ...kept });

  await page.evaluate(() => {
    globalThis.__storeRead = undefined;
  });
  opened.edit("src/systems/watch.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => probe(page)).toMatchObject({ system: "v2", ...kept });
  expect(await loads(page)).toBe(1);
});

test("an edit of the store file keeps both scores", async ({ page }) => {
  const opened = await scored(page);

  opened.edit("src/stores/run.ts", (text) => text.replaceAll("score: 0", "score: 9"));

  await expect.poll(() => probe(page)).toMatchObject({ first: 9, ...kept });
  expect(await loads(page)).toBe(1);
});

declare global {
  var __storeScene: string | undefined;
  var __storeSystem: string | undefined;
  var __storeFirst: number | undefined;
  var __storeRead: { run: number; level: number } | undefined;
  var __storeStates: { run: { score: number }; level: { score: number } } | undefined;
}
