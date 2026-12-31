/**
 * @file A save of an actor written with `satisfies` or `as` runs its new code: it keeps the name of
 * its binding. Real dev server, real page, real writes.
 */

import { expect, test, type Page } from "@playwright/test";
import { countLoads, loads, openApp, waitFrames, type App } from "./support";

declare global {
  interface Window {
    __open?(scene: string): Promise<unknown>;
    /** The code of each hero made. */
    __wrappedHeroes?: string[];
  }
}

const A = "src/actors/a.ts";

/** The actor is the one export: the file accepts its own update. */
const actor = (tag: string, wrapper: string): string =>
  `import { defineActor, definePrefab } from "@gwenjs/core/actor";
const prefab = definePrefab([]);
export const Hero = defineActor(prefab, () => void (globalThis.__wrappedHeroes ??= []).push("${tag}")) ${wrapper} object;
`;

const SPAWN = `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { Hero } from "../actors/a";
export const level = defineScene("level", () => {
  const hero = useActor(Hero);
  onEnter(() => void hero.spawn());
});
`;

const POOL = `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineActorPool, useActorPool } from "@gwenjs/core/actor";
import { Hero } from "../actors/a";
const Pool = defineActorPool(Hero, { size: 1 });
export const level = defineScene("level", () => {
  const pool = useActorPool(Pool);
  onEnter(() => void pool.acquire());
});
`;

const PROBE = `import { useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";
export default definePlugin(() => ({
  name: "hmr:probe",
  setup() {
    const engine = useEngine();
    window.__open = (scene) => engine.inject("scenes").replace(scene);
    window.__hmrProbe = {
      snapshot: () => ({ state: "", scene: null, entityCount: 0, frameCount: engine.getStats().frameCount }),
    };
  },
}));
`;

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

interface Options {
  readonly main?: "menu" | "level";
  readonly wrapper?: "satisfies" | "as";
  readonly level?: string;
}

/** The app on `main`, its hero tagged `old`. Returns what saves the hero tagged `new`. */
async function boot(
  page: Page,
  { main = "level", wrapper = "satisfies", level = SPAWN }: Options = {},
): Promise<() => Promise<void>> {
  const running = await openApp({
    without: [
      "src/actors/Extra.ts",
      "src/actors/Marker.ts",
      "src/layouts/Hud.ts",
      "src/systems/Counter.ts",
    ],
    files: {
      "gwen.config.ts": `import { defineConfig } from "@gwenjs/app";
export default defineConfig({ mainScene: "${main}", engine: { maxEntities: 100 } });
`,
      "src/plugins/probe.ts": PROBE,
      "src/scenes/menu.ts": `import { defineScene } from "@gwenjs/core/scene";
export const menu = defineScene("menu", () => {});
`,
      "src/scenes/level.ts": level,
      [A]: actor("old", wrapper),
    },
  });
  app = running;
  await countLoads(page);
  await page.goto(running.url);
  await waitFrames(page);
  return async () => {
    // A swap that applies, or a page that reloads: both end the save.
    const ended = page.waitForEvent("console", (m) =>
      /\[GWEN HMR\] (applied|full reload)/.test(m.text()),
    );
    running.edit(A, () => actor("new", wrapper));
    await ended;
  };
}

const heroes = (page: Page) => page.evaluate(() => window.__wrappedHeroes);
const visit = (page: Page, scene: string) => page.evaluate((name) => window.__open?.(name), scene);

/** The hero on screen is rebuilt by the save, in the one page. */
async function swapsLive(page: Page, options: Options): Promise<void> {
  const save = await boot(page, options);
  await expect.poll(() => heroes(page)).toEqual(["old"]);

  await save();

  expect(await heroes(page)).toEqual(["old", "new"]);
  expect(await loads(page)).toBe(1);
}

test("satisfies, live scene", async ({ page }) => {
  await swapsLive(page, {});
});

test("satisfies, left scene", async ({ page }) => {
  const save = await boot(page, { main: "menu" });
  await visit(page, "level");
  expect(await heroes(page)).toEqual(["old"]);
  await visit(page, "menu");

  await save();

  await visit(page, "level");
  expect(await heroes(page)).toEqual(["old", "new"]);
  expect(await loads(page)).toBe(1);
});

test("satisfies, first visit", async ({ page }) => {
  const save = await boot(page, { main: "menu" });

  await save();

  await visit(page, "level");
  expect(await heroes(page)).toEqual(["new"]);
  expect(await loads(page)).toBe(1);
});

test("as actor", async ({ page }) => {
  await swapsLive(page, { wrapper: "as" });
});

test("satisfies pool", async ({ page }) => {
  await swapsLive(page, { level: POOL });
});
