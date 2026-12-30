/**
 * @file Dev reloads the page for an actor renamed in a save its file accepts: the old definition
 * cannot be swapped under another name. Real dev server, real page, real writes.
 */

import { expect, test, type Page } from "@playwright/test";
import {
  consoleLines,
  countLoads,
  frameCount,
  loads,
  openApp,
  waitFrames,
  type App,
} from "./support";

declare global {
  interface Window {
    __replace?(scene: string): Promise<unknown>;
    /** The code of each hero the level spawned. */
    __spawned?: unknown[];
  }
}

const A = "src/actors/a.ts";
const RENAMED = 'actor "hero" was renamed "knight"';

/** A file of definitions only: it accepts its own update. */
const actor = (name: string, tag: string): string =>
  `import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
export const Hero = defineActor("${name}", Prefab, () => ({ tag: "${tag}" }));
`;

const FILES = {
  "src/prefab.ts": `import { definePrefab } from "@gwenjs/core/actor";
export const Prefab = definePrefab([]);
`,
  [A]: actor("hero", "old"),
  "src/scenes/level.ts": `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { Hero } from "../actors/a";
export const level = defineScene("level", () => {
  const handle = useActor(Hero);
  onEnter(() => void (globalThis.__spawned ??= []).push(Hero._instances.get(handle.spawn())?.api?.tag));
});
`,
  "src/scenes/menu.ts": `import { defineScene } from "@gwenjs/core/scene";
export const menu = defineScene("menu", () => {});
`,
  "src/plugins/probe.ts": `import { useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";
export default definePlugin(() => ({
  name: "hmr:probe",
  setup() {
    const engine = useEngine();
    window.__replace = (scene) => engine.inject("scenes").replace(scene);
    window.__hmrProbe = {
      snapshot: () => ({ state: "", scene: null, entityCount: 0, frameCount: engine.getStats().frameCount }),
    };
  },
}));
`,
};

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** The app on `main`, and the lines of its console. */
async function boot(page: Page, main: "menu" | "level"): Promise<{ app: App; lines: string[] }> {
  app = await openApp({
    without: [
      "src/actors/Extra.ts",
      "src/actors/Marker.ts",
      "src/layouts/Hud.ts",
      "src/systems/Counter.ts",
    ],
    files: {
      ...FILES,
      "gwen.config.ts": `import { defineConfig } from "@gwenjs/app";
export default defineConfig({ mainScene: "${main}", engine: { maxEntities: 100 } });
`,
    },
  });
  await countLoads(page);
  const lines = consoleLines(page);
  await page.goto(app.url);
  await waitFrames(page);
  return { app, lines };
}

const spawned = (page: Page) => page.evaluate(() => window.__spawned?.at(-1));
const visit = (page: Page, scene: string) =>
  page.evaluate((name) => window.__replace?.(name), scene);

/** One reload and no second one, and one reason line with both names and the file. */
async function reloadedOnce(page: Page, lines: readonly string[]): Promise<void> {
  await expect.poll(() => loads(page)).toBe(2);
  await waitFrames(page);
  await waitFrames(page, (await frameCount(page)) + 20);
  expect(await loads(page)).toBe(2);
  const reasons = lines.filter((line) => line.includes("[GWEN HMR] full reload"));
  expect(reasons).toHaveLength(1);
  expect(reasons[0]).toContain(`${RENAMED} (${A})`);
}

const rename = (running: App): void => running.edit(A, () => actor("knight", "new"));

test("renamed live", async ({ page }) => {
  const { app: running, lines } = await boot(page, "level");
  await expect.poll(() => spawned(page)).toBe("old");

  rename(running);

  await reloadedOnce(page, lines);
  await expect.poll(() => spawned(page)).toBe("new");
});

test("renamed left", async ({ page }) => {
  const { app: running, lines } = await boot(page, "menu");
  await visit(page, "level");
  expect(await spawned(page)).toBe("old");
  await visit(page, "menu");

  rename(running);

  await reloadedOnce(page, lines);
  await visit(page, "level");
  expect(await spawned(page)).toBe("new");
});

test("renamed never entered", async ({ page }) => {
  const { app: running, lines } = await boot(page, "menu");

  rename(running);

  await reloadedOnce(page, lines);
  await visit(page, "level");
  expect(await spawned(page)).toBe("new");
});

test("edited, same name", async ({ page }) => {
  const { app: running, lines } = await boot(page, "menu");
  await visit(page, "level");
  await visit(page, "menu");
  const swapped = page.waitForEvent("console", (m) => m.text().includes("applied actor hero"));

  running.edit(A, () => actor("hero", "new"));

  await swapped;
  await visit(page, "level");
  expect(await spawned(page)).toBe("new");
  expect(await loads(page)).toBe(1);
  expect(lines.filter((line) => line.includes("[GWEN HMR] full reload"))).toEqual([]);
});
