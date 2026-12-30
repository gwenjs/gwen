/**
 * @file A saved system, zone or layout keeps its new code at the next visit of its scene, which
 * no save ran again. A rename reloads the page. Real dev server, real page, real writes.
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
    __show?(scene: string): Promise<unknown>;
    /** The code of each system setup, zone setup and layout load, in order. */
    __ran?: string[];
  }
}

const mark = (tag: string): string => `(globalThis.__ran ??= []).push("${tag}")`;

const system = (name: string, tag: string): string =>
  `import { defineSystem } from "@gwenjs/core/system";
export const Sys = defineSystem("${name}", () => void ${mark(tag)});
`;

const zone = (name: string, tag: string): string =>
  `import { defineZone } from "@gwenjs/core/zone";
export const Area = defineZone("${name}", {
  area: { x: 0, y: 0, width: 100, height: 100 },
  setup: () => void ${mark(tag)},
});
`;

const layout = (tag: string): string =>
  `import { defineLayout } from "@gwenjs/core/actor";
export const Hud = defineLayout(() => {
  ${mark(tag)};
  return {};
});
`;

const systemScene = (name: string): string =>
  `import { defineScene, useSystem } from "@gwenjs/core/scene";
import { Sys } from "../saved/${name}";
export const ${name}Scene = defineScene("${name}", () => void useSystem(Sys()));
`;

const zoneScene = (name: string): string =>
  `import { defineScene } from "@gwenjs/core/scene";
import { useZones } from "@gwenjs/core/zone";
import { Area } from "../saved/${name}";
export const ${name}Scene = defineScene("${name}", () => {
  useZones([Area], { focus: () => ({ x: 50, y: 50 }), loadDistance: 20 });
});
`;

const layoutScene = (name: string): string =>
  `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useLayout } from "@gwenjs/core/actor";
import { Hud } from "../saved/${name}";
export const ${name}Scene = defineScene("${name}", () => {
  const hud = useLayout(Hud, { lazy: true });
  onEnter(() => void hud.load());
});
`;

const PROBE = `import { useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";
export default definePlugin(() => ({
  name: "hmr:probe",
  setup() {
    const engine = useEngine();
    window.__show = (scene) => engine.inject("scenes").replace(scene);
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

/** The app on `menu` with `files` beside it, and the lines of its console. */
async function boot(page: Page, files: Record<string, string>) {
  const running = await openApp({
    without: [
      "src/actors/Extra.ts",
      "src/actors/Marker.ts",
      "src/layouts/Hud.ts",
      "src/systems/Counter.ts",
    ],
    files: {
      ...files,
      "gwen.config.ts": `import { defineConfig } from "@gwenjs/app";
export default defineConfig({ mainScene: "menu", engine: { maxEntities: 100 } });
`,
      "src/plugins/probe.ts": PROBE,
      "src/scenes/menu.ts": `import { defineScene } from "@gwenjs/core/scene";
export const menu = defineScene("menu", () => {});
`,
      "src/scenes/level.ts": `import { defineScene } from "@gwenjs/core/scene";
export const level = defineScene("level", () => {});
`,
    },
  });
  app = running;
  await countLoads(page);
  const lines = consoleLines(page);
  await page.goto(running.url);
  await waitFrames(page);

  const ran = () => page.evaluate(() => window.__ran ?? []);
  const show = (scene: string) => page.evaluate((name) => window.__show?.(name), scene);
  /** Leave for `menu`, enter `scene`, and wait for the code it runs. */
  const visit = async (scene: string): Promise<string | undefined> => {
    await show("menu");
    const before = (await ran()).length;
    await show(scene);
    await expect.poll(async () => (await ran()).length).toBeGreaterThan(before);
    return (await ran()).at(-1);
  };
  /** Save `src/saved/<name>.ts`, then wait for the line of its swap. */
  const save = async (name: string, text: string, line: string): Promise<void> => {
    const swapped = page.waitForEvent("console", (m) => m.text().includes(line));
    running.edit(`src/saved/${name}.ts`, () => text);
    await swapped;
  };
  return { running, lines, ran, show, visit, save };
}

/** One document load: no save asked for another. */
async function neverReloaded(page: Page, lines: readonly string[]): Promise<void> {
  await waitFrames(page, (await frameCount(page)) + 20);
  expect(await loads(page)).toBe(1);
  expect(lines.filter((line) => line.includes("[GWEN HMR] full reload"))).toEqual([]);
}

/** One reload and no second one, and one reason line with both names and the file. */
async function reloadedOnce(page: Page, lines: readonly string[], reason: string): Promise<void> {
  await expect.poll(() => loads(page)).toBe(2);
  await waitFrames(page);
  await waitFrames(page, (await frameCount(page)) + 20);
  expect(await loads(page)).toBe(2);
  const reasons = lines.filter((line) => line.includes("[GWEN HMR] full reload"));
  expect(reasons).toHaveLength(1);
  expect(reasons[0]).toContain(reason);
}

test("system edits", async ({ page }) => {
  const names = ["live", "left", "never"];
  const { lines, ran, show, visit, save } = await boot(
    page,
    Object.fromEntries(
      names.flatMap((name) => [
        [`src/saved/${name}.ts`, system(name, `${name}:old`)],
        [`src/scenes/${name}.ts`, systemScene(name)],
      ]),
    ),
  );
  await visit("left");
  await visit("live");

  for (const name of names) {
    await save(name, system(name, `${name}:new`), `applied system ${name} (`);
  }
  await expect.poll(async () => (await ran()).at(-1)).toBe("live:new");
  const entered = [await visit("left"), await visit("never"), await visit("live")];
  await show("menu");

  expect(entered).toEqual(["left:new", "never:new", "live:new"]);
  await neverReloaded(page, lines);
});

test("system renamed", async ({ page }) => {
  const { running, lines, visit } = await boot(page, {
    "src/saved/live.ts": system("counter", "old"),
    "src/scenes/live.ts": systemScene("live"),
  });
  expect(await visit("live")).toBe("old");

  running.edit("src/saved/live.ts", () => system("tally", "new"));

  await reloadedOnce(page, lines, 'system "counter" was renamed "tally" (src/saved/live.ts)');
  expect(await visit("live")).toBe("new");
});

test("zone edited", async ({ page }) => {
  const { lines, ran, visit, save } = await boot(page, {
    "src/saved/live.ts": zone("a", "a:old"),
    "src/scenes/live.ts": zoneScene("live"),
    "src/saved/never.ts": zone("b", "b:old"),
    "src/scenes/never.ts": zoneScene("never"),
  });
  expect(await visit("live")).toBe("a:old");

  await save("never", zone("b", "b:new"), "applied zone b (0)");
  await save("live", zone("a", "a:new"), "applied zone a (1)");
  await expect.poll(async () => (await ran()).at(-1)).toBe("a:new");

  expect([await visit("live"), await visit("never")]).toEqual(["a:new", "b:new"]);
  await neverReloaded(page, lines);
});

test("zone renamed", async ({ page }) => {
  const { running, lines, visit } = await boot(page, {
    "src/saved/live.ts": zone("a", "old"),
    "src/scenes/live.ts": zoneScene("live"),
  });
  expect(await visit("live")).toBe("old");

  running.edit("src/saved/live.ts", () => zone("b", "new"));

  await reloadedOnce(page, lines, 'zone "a" was renamed "b" (src/saved/live.ts)');
  expect(await visit("live")).toBe("new");
});

test("layout edited", async ({ page }) => {
  const { lines, visit, save } = await boot(page, {
    "src/saved/never.ts": layout("old"),
    "src/scenes/never.ts": layoutScene("never"),
  });

  await save("never", layout("new"), "applied layout");

  expect(await visit("never")).toBe("new");
  await neverReloaded(page, lines);
});
