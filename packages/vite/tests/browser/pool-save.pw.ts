/**
 * @file A save rebuilds the pool of a left scene or of a plugin. Real dev server, real page, real
 * writes: each save waits for the line of its swap, and the page never reloads.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { countLoads, frameCount, loads, openApp, waitFrames, type App } from "./support";

declare global {
  interface Window {
    __switchScene?(name: string): Promise<void>;
    /** Acquires one actor from `pool`: its code and the size of its pool, or the error code. */
    __acquire?(pool: unknown, actor: unknown): string;
    /** What each enter of the scene acquired. */
    __acquired?: unknown[];
    /** Acquires from the pool of the plugin. */
    __kit?(): string;
    /** Fills the pool of the scene on screen: two actors in use and one waiting. */
    __fill?(): void;
    /** The code of each hero the engine holds. */
    __heroes?(): unknown[];
    /** The code of each hero whose `onDestroy` ran. */
    __destroyed?: string[];
  }
}

const HERO = "src/actors/hero.ts";
const LEVEL = "src/scenes/level.ts";
const POOL = "src/pools/hero.ts";
const KIT = "src/plugins/zkit.ts";

const PREFAB = `import { definePrefab } from "@gwenjs/core/actor";
import { Score } from "./components/Score";
export const Prefab = definePrefab([{ def: Score, defaults: { value: 1 } }]);
`;
/** `plain`: an export that is no definition, so the file does not accept its own update. */
const hero = (tag: string, plain = false): string =>
  `import { defineActor, onDestroy } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
${plain ? "export const HERO_HP = 10;\n" : ""}export const Hero = defineActor("hero", Prefab, () => {
  onDestroy(() => void (globalThis.__destroyed ??= []).push("${tag}"));
  return { tag: "${tag}" };
});
`;
const pool = (size: number, scope?: "global"): string =>
  `const Pool = defineActorPool(Hero, { size: ${size}${scope ? `, scope: "${scope}"` : ""} });\n`;
const poolFile = (size: number, scope?: "global"): string =>
  `import { defineActorPool } from "@gwenjs/core/actor";
import { Hero } from "../actors/hero";
export ${pool(size, scope)}`;
/** The scene, with `definition` of its pool, or the pool of the pool file. */
const level = (version: number, definition?: string): string =>
  `import { useEngine } from "@gwenjs/core";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineActorPool, useActorPool } from "@gwenjs/core/actor";
import { Hero } from "../actors/hero";
${definition ?? 'import { Pool } from "../pools/hero";\n'}
export const level = defineScene("level", () => {
  const engine = useEngine();
  const handle = useActorPool(Pool);
  onEnter(() => {
    (globalThis.__acquired ??= []).push("v${version} " + window.__acquire(handle, Hero));
    window.__fill = () => {
      const ids = [handle.acquire(), handle.acquire()];
      handle.release(ids[1]);
    };
    window.__heroes = () => engine.run(() => [...Hero._instances.values()].map((each) => each.api.tag));
  });
});
`;
const menu = `import { defineScene } from "@gwenjs/core/scene";
export const menu = defineScene("menu", () => {});
`;
/** A plugin that installs the pool: no scene owns it. */
const kit = (size: number): string =>
  `import { definePlugin } from "@gwenjs/kit/plugin";
import { defineActorPool, useActorPool } from "@gwenjs/core/actor";
import { Hero } from "../actors/hero";
${pool(size, "global")}
export default definePlugin(() => ({
  name: "game:kit",
  async setup(engine) {
    await engine.use(Hero.plugin);
    await engine.use(Pool.plugin);
    window.__kit = () =>
      globalThis.__engine.run(() => window.__acquire(useActorPool(Pool), Hero));
  },
}));
`;
/** The plugin of `kit`, on the pool of the pool file: a scene shares it, so the pool is global. */
const sharedKit = `import { definePlugin } from "@gwenjs/kit/plugin";
import { useActorPool } from "@gwenjs/core/actor";
import { Hero } from "../actors/hero";
import { Pool } from "../pools/hero";
export default definePlugin(() => ({
  name: "game:kit",
  async setup(engine) {
    await engine.use(Hero.plugin);
    await engine.use(Pool.plugin);
    window.__kit = () =>
      globalThis.__engine.run(() => window.__acquire(useActorPool(Pool), Hero));
  },
}));
`;
const PROBE = `import { useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";
window.__acquire = (pool, actor) => {
  try {
    const id = pool.acquire();
    return actor._instances.get(id)?.api?.tag + "/" + pool.stats().size;
  } catch (error) {
    return error.code;
  }
};
export default definePlugin(() => ({
  name: "hmr:probe",
  setup() {
    const engine = useEngine();
    globalThis.__engine = engine;
    window.__switchScene = (name) => engine.inject("scenes").replace(name);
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

/** The app with `files`, on the menu. */
async function boot(page: Page, files: Readonly<Record<string, string>>): Promise<void> {
  await countLoads(page);
  app = await openApp({
    without: [
      "src/actors/Extra.ts",
      "src/actors/Marker.ts",
      "src/layouts/Hud.ts",
      "src/systems/Counter.ts",
    ],
    files: {
      "gwen.config.ts": `import { defineConfig } from "@gwenjs/app";
export default defineConfig({ mainScene: "menu", engine: { maxEntities: 1000 } });
`,
      "src/prefab.ts": PREFAB,
      "src/plugins/probe.ts": PROBE,
      "src/scenes/menu.ts": menu,
      [HERO]: hero("a1"),
      ...files,
    },
  });
  await page.goto(app.url);
  await waitFrames(page);
}

/**
 * One write of `file`, then wait for the line of each swap of `what`. Some frames pass first: a
 * second write of one path within 50 ms is lost on Linux.
 */
async function save(page: Page, file: string, text: string, ...what: string[]): Promise<void> {
  await waitFrames(page, (await frameCount(page)) + 5);
  const swapped = (what.length > 0 ? what : ["scene level"]).map((each) =>
    page.waitForEvent("console", (m) => m.text().includes(`applied ${each}`)),
  );
  writeFileSync(join(app?.root ?? "", file), text);
  await Promise.all(swapped);
}

/** Enter the scene from the menu: what it acquired. The menu stays on screen afterwards. */
async function visit(page: Page): Promise<string> {
  return page.evaluate(async () => {
    window.__acquired = [];
    await window.__switchScene?.("level");
    const acquired = String(window.__acquired.at(-1));
    await window.__switchScene?.("menu");
    return acquired;
  });
}

test("scene file", async ({ page }) => {
  await boot(page, { [LEVEL]: level(1, pool(3)) });
  const seen = [await visit(page)];
  await save(page, LEVEL, level(2, pool(4)));
  seen.push(await visit(page));
  await save(page, LEVEL, level(3, pool(5)));
  seen.push(await visit(page));

  expect(seen).toEqual(["v1 a1/3", "v2 a1/4", "v3 a1/5"]);
  expect(await loads(page)).toBe(1);
});

test("own file", async ({ page }) => {
  await boot(page, { [POOL]: poolFile(3), [LEVEL]: level(1) });
  const seen = [await visit(page)];
  for (const size of [4, 5]) {
    await save(page, POOL, poolFile(size));
    seen.push(await visit(page));
  }

  expect(seen).toEqual(["v1 a1/3", "v1 a1/4", "v1 a1/5"]);
  expect(await loads(page)).toBe(1);
});

test("actor constant", async ({ page }) => {
  await boot(page, { [HERO]: hero("a1", true), [LEVEL]: level(1, pool(3)) });
  const seen = [await visit(page)];
  for (const tag of ["a2", "a3"]) {
    await save(page, HERO, hero(tag, true));
    seen.push(await visit(page));
  }

  expect(seen).toEqual(["v1 a1/3", "v1 a2/3", "v1 a3/3"]);
  expect(await loads(page)).toBe(1);
});

test("plugin pool", async ({ page }) => {
  await boot(page, { [HERO]: hero("a1", true), [KIT]: kit(3) });
  const acquire = () => page.evaluate(() => window.__kit?.());
  const seen = [await acquire()];
  await save(page, KIT, kit(4), "plugin game:kit");
  seen.push(await acquire());
  await save(page, HERO, hero("a2", true), "plugin game:kit");
  seen.push(await acquire());

  expect(seen).toEqual(["a1/3", "a1/4", "a2/4"]);
  expect(await loads(page)).toBe(1);
});

test("plugin and scene pool", async ({ page }) => {
  await boot(page, {
    [HERO]: hero("a1", true),
    [POOL]: poolFile(3, "global"),
    [KIT]: sharedKit,
    [LEVEL]: level(1),
  });
  const acquire = () => page.evaluate(() => window.__kit?.());
  const both = ["plugin game:kit", "scene level"];
  await visit(page);
  const seen = [await acquire()];
  // The scene is left, not visited again before the plugin acquires.
  await save(page, POOL, poolFile(4, "global"), ...both);
  seen.push(await acquire());
  await visit(page);
  await save(page, HERO, hero("a2", true), ...both);
  seen.push(await acquire());

  expect(seen).toEqual(["a1/3", "a1/4", "a2/4"]);
  expect(await loads(page)).toBe(1);
});

test("global pool", async ({ page }) => {
  await boot(page, { [LEVEL]: level(1, pool(3, "global")) });
  await page.evaluate(async () => {
    await window.__switchScene?.("level");
    window.__fill?.();
    // The release is flushed at the end of the frame.
    for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame);
    await window.__switchScene?.("menu");
  });
  expect(await page.evaluate(() => window.__heroes?.())).toEqual(["a1", "a1", "a1"]);

  await save(page, LEVEL, level(2, pool(3, "global")));

  expect(await visit(page)).toBe("v2 a1/3");
  expect(await page.evaluate(() => window.__destroyed)).toEqual(["a1", "a1", "a1"]);
  expect(await page.evaluate(() => window.__heroes?.())).toEqual(["a1"]);
  expect(await loads(page)).toBe(1);
});
