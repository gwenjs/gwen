import { expect, test, type Page } from "@playwright/test";
import { consoleLines, countLoads, loads, openApp, type App } from "./support";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

const setupMarker = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => globalThis.__zoneSetup);

/** Frames the zone has run since it was first built. A rebuild with a lost state restarts at 0. */
const ticks = (page: Page): Promise<number> =>
  page.evaluate(() => globalThis.__zoneState?.ticks ?? -1);

test("editing a loaded zone file rebuilds it", async ({ page }) => {
  app = await openApp({ fixture: "zone-hmr-app" });
  await countLoads(page);
  const lines = consoleLines(page);
  await page.goto(app.url);
  await expect.poll(() => setupMarker(page)).toBe("v1");
  await page.evaluate(() => {
    window.__mark = "alive";
  });
  await expect.poll(() => ticks(page)).toBeGreaterThan(60);
  const before = await ticks(page);

  app.edit("src/zones/forest.ts", (text) => text.replace('"v1"', '"v2"'));

  await expect.poll(() => setupMarker(page)).toBe("v2");
  await expect.poll(() => ticks(page)).toBeGreaterThan(before);
  expect(await loads(page)).toBe(1);
  expect(await page.evaluate(() => window.__mark)).toBe("alive");
  expect(lines.some((line) => line.includes("[GWEN HMR] applied zone Forest (1)"))).toBe(true);
});

declare global {
  var __zoneSetup: string | undefined;
  var __zoneState: { ticks: number } | undefined;
}
