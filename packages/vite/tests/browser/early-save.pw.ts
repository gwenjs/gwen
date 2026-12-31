/**
 * @file A scene the dev server read, saved before the watcher holds it, reaches the page (#2309):
 * the public `gwen()`, a real server, a real browser. A held `stat` makes the hole.
 */
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { Plugin } from "vite";
import type { App } from "./support";
import type {} from "../fixtures/store-hmr-app/src/globals";

/** The disk the watcher of vite reads: loaded before vite, which `./support` loads. */
const disk = await import("./early-save-disk");
const { countLoads, loads, openApp } = await import("./support");

// A worker option: this file gets a worker of its own, where no other test has loaded vite.
test.use({ launchOptions: {} });

/** A watcher that reads the disk as on Linux, on every system: no fsevents, no polling. */
const NODE_FS: Plugin = {
  name: "test:node-fs",
  config: () => ({ server: { watch: { useFsEvents: false, usePolling: false } } }),
};

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  disk.release();
});

/** What the scene wrote at its last run. */
const scene = (page: Page) => page.evaluate(() => globalThis.__storeScene);

/** The scene on screen, then saved: the server has read it and the watcher does not hold it. */
async function savedEarly(page: Page): Promise<void> {
  const file = join("src", "scenes", "main.ts");
  disk.hold((path) => path.endsWith(file));
  const opened = await openApp({ fixture: "store-hmr-app", extraPlugins: [NODE_FS] });
  app = opened;
  await countLoads(page);
  await page.goto(opened.url);
  await page.waitForFunction(() => globalThis.__storeSystem === "v1");
  opened.edit("src/scenes/main.ts", (text) => text.replace('"v1"', '"v2"'));
}

test("early scene", async ({ page }) => {
  await savedEarly(page);

  await expect.poll(() => scene(page), { timeout: 5_000 }).toBe("v2");
  expect(await loads(page)).toBe(1);
});

test("early reload", async ({ page }) => {
  await savedEarly(page);
  // Far longer than the two looks that tell the save.
  await page.waitForTimeout(500);

  await page.reload();
  await page.waitForFunction(() => globalThis.__storeSystem !== undefined);

  expect(await scene(page)).toBe("v2");
});
