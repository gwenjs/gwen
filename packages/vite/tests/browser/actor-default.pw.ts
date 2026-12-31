/**
 * @file A save of an actor exported by default, or of a `satisfies` actor of an imported prefab,
 * runs its new code: the build gives it a name that stays. An actor the build cannot name reloads
 * the page. Real dev server, real page, real writes.
 */

import { expect, test, type Page } from "@playwright/test";
import { consoleLines, countLoads, loads, openApp, waitFrames, type App } from "./support";

declare global {
  interface Window {
    __open?(scene: string): Promise<unknown>;
    /** The code of each hero made. */
    __savedHeroes?: string[];
    /** The names of the two actors of the files named `hero.ts`. */
    __actorNames?: string[];
  }
}

const A = "src/actors/a.ts";

const made = (tag: string): string => `(globalThis.__savedHeroes ??= []).push("${tag}")`;

/** The actor is the one export: the file accepts its own update. Its prefab is imported. */
const actor = (tag: string, form: "default" | "satisfies", prefab = "../prefab"): string =>
  `import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "${prefab}";
${form === "default" ? "export default" : "export const Hero ="} defineActor(Prefab, () => void ${made(tag)})${form === "default" ? "" : " satisfies object"};
`;

/** No name for the build: a `satisfies` actor whose prefab is read through a namespace import. */
const unnamed = (tag: string): string =>
  `import { defineActor } from "@gwenjs/core/actor";
import * as prefabs from "../prefab";
export const Hero = defineActor(prefabs.Prefab, () => void ${made(tag)}) satisfies object;
`;

const level = (
  binding: string,
): string => `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import ${binding} from "../actors/a";
export const level = defineScene("level", () => {
  const hero = useActor(Hero);
  onEnter(() => void hero.spawn());
});
`;

const POOL = `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineActorPool, useActorPool } from "@gwenjs/core/actor";
import Hero from "../actors/a";
const Pool = defineActorPool(Hero, { size: 1 });
export const level = defineScene("level", () => {
  const pool = useActorPool(Pool);
  onEnter(() => void pool.acquire());
});
`;

const HEROES = `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import First from "../a/hero";
import Second from "../b/hero";
export const level = defineScene("level", () => {
  const first = useActor(First);
  const second = useActor(Second);
  onEnter(() => {
    window.__actorNames = [First.__actorName__, Second.__actorName__];
    first.spawn();
    second.spawn();
  });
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
  readonly form?: "default" | "satisfies";
  readonly level?: string;
  readonly files?: Readonly<Record<string, string>>;
  /** The actor file by tag, in place of the one `form` writes. */
  readonly source?: (tag: string) => string;
}

/** The app on `main`, its hero tagged `old`. Returns what saves the hero tagged `new`. */
async function boot(
  page: Page,
  {
    main = "level",
    form = "default",
    level: scene = level("Hero"),
    files,
    source = (tag) => actor(tag, form),
  }: Options = {},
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
      "src/prefab.ts": `import { definePrefab } from "@gwenjs/core/actor";
export const Prefab = definePrefab([]);
`,
      "src/scenes/menu.ts": `import { defineScene } from "@gwenjs/core/scene";
export const menu = defineScene("menu", () => {});
`,
      "src/scenes/level.ts": scene,
      [A]: source("old"),
      ...files,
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
    running.edit(A, () => source("new"));
    await ended;
  };
}

const heroes = (page: Page) => page.evaluate(() => window.__savedHeroes);
const visit = (page: Page, scene: string) => page.evaluate((name) => window.__open?.(name), scene);

/** The hero on screen is rebuilt by the save, in the one page. */
async function swapsLive(page: Page, options: Options): Promise<void> {
  const save = await boot(page, options);
  await expect.poll(() => heroes(page)).toEqual(["old"]);

  await save();

  expect(await heroes(page)).toEqual(["old", "new"]);
  expect(await loads(page)).toBe(1);
}

test("default export, live scene", async ({ page }) => {
  await swapsLive(page, {});
});

test("default export, left scene", async ({ page }) => {
  const save = await boot(page, { main: "menu" });
  await visit(page, "level");
  expect(await heroes(page)).toEqual(["old"]);
  await visit(page, "menu");

  await save();

  await visit(page, "level");
  expect(await heroes(page)).toEqual(["old", "new"]);
  expect(await loads(page)).toBe(1);
});

test("default export, first visit", async ({ page }) => {
  const save = await boot(page, { main: "menu" });

  await save();

  await visit(page, "level");
  expect(await heroes(page)).toEqual(["new"]);
  expect(await loads(page)).toBe(1);
});

test("default export pool", async ({ page }) => {
  await swapsLive(page, { level: POOL });
});

test("satisfies, imported prefab", async ({ page }) => {
  await swapsLive(page, { form: "satisfies", level: level("{ Hero }") });
});

test("a counter name reloads and runs the new code", async ({ page }) => {
  const lines = consoleLines(page);
  const save = await boot(page, { level: level("{ Hero }"), source: unnamed });
  await expect.poll(() => heroes(page)).toEqual(["old"]);

  await save();

  await expect.poll(() => loads(page)).toBe(2);
  await expect.poll(() => heroes(page)).toEqual(["new"]);
  expect(lines.filter((line) => line.includes("[GWEN HMR] applied"))).toEqual([]);
  expect(lines.join("\n")).toMatch(
    /actor "actor-\d+" has no written name: write defineActor\("Hero", …\)/,
  );
});

test("two hero files", async ({ page }) => {
  const lines = consoleLines(page);
  await boot(page, {
    level: HEROES,
    files: {
      "src/a/hero.ts": actor("a", "default"),
      "src/b/hero.ts": actor("b", "default"),
    },
  });

  await expect.poll(() => heroes(page)).toEqual(["a", "b"]);
  const [first, second] = (await page.evaluate(() => window.__actorNames)) ?? [];
  expect(first).toMatch(/^hero-[a-z][0-9a-z]{3}$/);
  expect(second).toMatch(/^hero-[a-z][0-9a-z]{3}$/);
  expect(first).not.toBe(second);
  expect(lines.filter((line) => line.includes("CORE:ACTOR_NAME_DUPLICATE"))).toEqual([]);
});
