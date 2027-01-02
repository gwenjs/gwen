/**
 * @file The delete of a file the page already dropped does not reload it (#2310). Real dev server,
 * real page, real files. The watcher is the one of Linux: it holds a delete 100 ms, so a rename
 * saved with its scene tells the delete after the update. "No reload" is read after a later save.
 */

import { renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { HotPayload, Plugin } from "vite";
import { countLoads, loads, openApp, waitFrames, type App } from "./support";

declare global {
  interface Window {
    __visit?(name: string): Promise<string>;
    __tags?: unknown[];
    __ran?: string[];
    __pruned?: string[];
    __errors?: string[];
    /** A worker answered. */
    __w?: number;
  }
}

const F = "src/actors/fresh.ts";
const R = "src/actors/renamed.ts";
const CHILD = "src/actors/child.ts";
const CHILD2 = "src/actors/child2.ts";
const LVL = "src/scenes/level.ts";
const MENU = "src/scenes/menu.ts";
const OLD = "src/old.ts";
const SHARED = "src/shared.ts";
const EXTRA = "src/plugins/extra.ts";

const OLD_IMPORT = 'import "../old";\n';
const SHARES = 'import "../shared";\n';
const VALUE = "export const VALUE = 1;\n";
/** An export that is no definition: the file does not accept its own update. */
const PLAIN = "export const HERO_HP = 10;\n";
const WORKER = 'if (typeof document === "undefined") postMessage(1);\n';
const useWorker = (file: string): string =>
  `new Worker(new URL("../${file}", import.meta.url), { type: "module" }).onmessage = () => void (window.__w = 1);\n`;

const mark = (key: string): string => `(globalThis.__ran ??= []).push("${key}");\n`;
const actor = (tag: string, name = "hero", binding = "Hero"): string =>
  `export const ${binding} = defineActor("${name}", Prefab, () => ({ tag: "${tag}" }));\n`;
const actorFile = (key: string, ...parts: string[]): string =>
  `import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
${mark(key)}${parts.join("")}`;

const record = (spawn: string, binding = "Hero"): string =>
  `(globalThis.__tags ??= []).push(${binding}._instances.get(${spawn})?.api?.tag)`;
const scene = (name: string, from: string, version: number, extra = ""): string =>
  `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { Hero } from "../actors/${from}";
${mark(`${name}:${version}`)}${extra}
export const ${name} = defineScene("${name}", () => {
  const handle = useActor(Hero);
  onEnter(() => void ${record("handle.spawn()")});
});
`;
const level = (from: string, version: number, extra = ""): string =>
  scene("level", from, version, extra);
/** The level, which also spawns the bee the hero file hands over. */
const pair = (from: string, version: number, extra = ""): string =>
  level(from, version, extra).replace(
    "onEnter(() => void",
    `const bee = useActor(globalThis.__bee());
  onEnter(() => void ${record("bee.spawn()", "globalThis.__bee()")});
  onEnter(() => void`,
  );
const child = (version: number): string =>
  actorFile(`c:${version}`, PLAIN, actor(`bee@${version}`, "bee", "Bee"));
const parent = (key: string, from: string, tag: string): string =>
  `import { Bee } from "./${from}";\nglobalThis.__bee = () => Bee;\n` +
  actorFile(key, PLAIN, actor(tag));
const menu = (version: number, extra: string): string =>
  `import { defineScene } from "@gwenjs/core/scene";
${mark(`menu:${version}`)}${extra}export const menu = defineScene("menu", () => {});
`;

const PREFAB = `import { definePrefab } from "@gwenjs/core/actor";
import { Score } from "./components/Score";
export const Prefab = definePrefab([{ def: Score, defaults: { value: 1 } }]);
`;
const PROBE = `import { useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";
export default definePlugin(() => ({
  name: "hmr:probe",
  setup() {
    const engine = useEngine();
    engine.errors.on((event) => void (globalThis.__errors ??= []).push(event.error?.code));
    window.__visit = async (name) => {
      try {
        await engine.inject("scenes").replace(name);
        return "ok";
      } catch (error) {
        return String(error?.code);
      }
    };
    window.__hmrProbe = {
      snapshot: () => ({ state: "", scene: null, entityCount: 0, frameCount: engine.getStats().frameCount }),
    };
  },
}));
if (import.meta.hot) {
  import.meta.hot.on("vite:beforePrune", ({ paths }) => void (globalThis.__pruned ??= []).push(...paths));
}
`;
const EXTRA_PLUGIN = `import { definePlugin } from "@gwenjs/kit/plugin";
export default definePlugin(() => ({ name: "extra:one", setup() {} }));
`;

/** What the server handled, `<type> <file>`, and what it sent the page. */
const heard: string[] = [];
const sends: string[] = [];
const reloads = (): string[] => sends.filter((each) => each.startsWith("full-reload"));

function note(payload: HotPayload): void {
  if (payload.type === "update") {
    for (const update of payload.updates) sends.push(`update ${update.path}`);
  }
  if (payload.type === "full-reload") {
    sends.push(`full-reload ${basename(payload.triggeredBy ?? "")}`);
  }
}

const WIRE: Plugin = {
  name: "test-wire",
  config: () => ({ server: { watch: { useFsEvents: false, usePolling: false } } }),
  configureServer(server) {
    const hot = server.environments.client.hot;
    const send = hot.send.bind(hot);
    hot.send = (payload: HotPayload) => {
      note(payload);
      send(payload);
    };
  },
  hotUpdate({ type, file }) {
    if (this.environment.name !== "client") return;
    const shown = relative(this.environment.config.root, file).split(sep).join("/");
    heard.push(`${type} ${shown}`);
  },
};

let app: App | undefined;
let menuVersion = 1;
let menuExtra = "";

// Once by page: `boot` runs again in one test, and each app is its own origin.
test.beforeEach(({ page }) => countLoads(page));

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

const abs = (file: string): string => join(app?.root ?? "", file);

function write(files: Readonly<Record<string, string>>): void {
  for (const [file, text] of Object.entries(files)) writeFileSync(abs(file), text);
}

/** The hero in `fresh.ts`, the level that spawns it and imports `old.ts`: entered, then left. */
async function boot(
  page: Page,
  files: Readonly<Record<string, string>> = {},
  extra = "",
): Promise<void> {
  await app?.close();
  menuVersion = 1;
  menuExtra = extra;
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
      [MENU]: menu(menuVersion, menuExtra),
      [OLD]: VALUE,
      [F]: actorFile("f:1", PLAIN, actor("hero@f")),
      [LVL]: level("fresh", 1, OLD_IMPORT),
      ...files,
    },
    extraPlugins: [WIRE],
  });
  await page.goto(app.url);
  await waitFrames(page);
  await page.evaluate(() => window.__visit?.("level"));
  await page.evaluate(() => window.__visit?.("menu"));
  heard.length = 0;
  sends.length = 0;
}

const ran = (page: Page, key: string) =>
  page.waitForFunction((each) => window.__ran?.includes(each) === true, key);
const pruned = (page: Page, file: string) =>
  page.waitForFunction((each) => window.__pruned?.includes(each) === true, `/${file}`);

/** Delete `file` and wait until the server handles it. */
async function remove(file: string): Promise<void> {
  rmSync(abs(file));
  await expect.poll(() => heard).toContain(`delete ${file}`);
}

/** A next save reaches the page: only then is "no reload" read. */
async function noReload(page: Page): Promise<void> {
  menuVersion += 1;
  const seen = sends.length;
  write({ [MENU]: menu(menuVersion, menuExtra) });
  await expect.poll(() => sends.slice(seen)).toContain(`update /${MENU}`);
  expect(reloads()).toEqual([]);
  await ran(page, `menu:${menuVersion}`);
  expect(await loads(page)).toBe(1);
}

/** Where a guard starts: the level saved as `next` drops `old.ts`, deleted then. The base reloads. */
async function control(page: Page, next: string): Promise<void> {
  write({ [LVL]: next });
  await pruned(page, OLD);
  await remove(OLD);
  await noReload(page);
}

/** Enter the level from the menu: the codes of the actors it spawned, or why it was refused. */
function enter(page: Page): Promise<string> {
  return page.evaluate(async () => {
    await window.__visit?.("menu");
    window.__tags = [];
    const result = await window.__visit?.("level");
    return result === "ok" ? window.__tags.join(" ") : String(result);
  });
}

/** The hero moves to `renamed.ts`. */
const moved = (scene = level("renamed", 3)): Record<string, string> => ({
  [R]: actorFile("r:1", PLAIN, actor("hero@r")),
  [LVL]: scene,
});

test("renamed and saved together", async ({ page }) => {
  await boot(page);

  renameSync(abs(F), abs(R));
  write(moved());
  await expect.poll(() => heard).toContain(`delete ${F}`);

  await noReload(page);
  expect(await enter(page)).toBe("hero@r");
});

test("deleted after the save, live or left", async ({ page }) => {
  for (const live of [false, true]) {
    await boot(page);
    if (live) await page.evaluate(() => window.__visit?.("level"));

    write(moved());
    await pruned(page, F);
    await remove(F);

    await noReload(page);
    expect(await enter(page)).toBe("hero@r");
  }
});

test("a new scene that throws", async ({ page }) => {
  const atLoad = level("renamed", 3, 'throw new Error("boom");\n');
  const onEnter = level("renamed", 3).replace(
    "onEnter(() => void",
    'onEnter(() => { throw new Error("boom"); });\n  onEnter(() => void',
  );
  for (const bad of [atLoad, onEnter]) {
    await boot(page);
    write(moved(bad));
    await pruned(page, F);
    if (bad === onEnter) await enter(page);

    await remove(F);
    write({ [LVL]: level("renamed", 4) });
    await ran(page, "level:4");

    await noReload(page);
    await expect.poll(() => enter(page)).toBe("hero@r");
  }
});

test("a dropped worker file reloads", async ({ page }) => {
  const files = {
    "src/w.ts": WORKER,
    [LVL]: level("fresh", 1, `${OLD_IMPORT}import "../w";\n`),
  };
  await boot(page, files, useWorker("w.ts"));
  await page.waitForFunction(() => window.__w === 1);
  // The level drops both: `w.ts` is still the file of the worker.
  await control(page, level("fresh", 2));
  await pruned(page, "src/w.ts");

  await remove("src/w.ts");

  await expect.poll(() => loads(page)).toBe(2);
});

test("a lone worker or self import reloads", async ({ page }) => {
  const files = { "src/lone.ts": WORKER, "src/alone.ts": VALUE };
  await boot(page, files, useWorker("lone.ts"));
  await control(page, level("fresh", 2));

  await page.evaluate('import("/src/alone.ts")');
  await remove("src/alone.ts");
  await expect.poll(() => loads(page)).toBe(2);

  await page.waitForFunction(() => window.__w === 1);
  await remove("src/lone.ts");
  await expect.poll(() => loads(page)).toBe(3);
});

test("one of two importers drops it", async ({ page }) => {
  await boot(page, {
    [SHARED]: VALUE,
    [LVL]: level("fresh", 1, OLD_IMPORT + SHARES),
    "src/scenes/shop.ts": scene("shop", "fresh", 1, SHARES),
  });
  await control(page, level("fresh", 2));

  sends.length = 0;
  await remove(SHARED);

  await expect.poll(() => sends).toContain("update /src/scenes/shop.ts");
  await noReload(page);
});

test("deleted before the page asks", async ({ page }) => {
  await boot(page, { [SHARED]: VALUE, [LVL]: level("fresh", 1, OLD_IMPORT + SHARES) });
  await control(page, level("fresh", 2, SHARES));
  // The server still counts the level as an importer until the page asks for its new code.
  await page.route(/\/scenes\/level\.ts\?/, async (route) => {
    await expect.poll(() => heard).toContain(`delete ${SHARED}`);
    await route.continue();
  });

  sends.length = 0;
  write({ [LVL]: level("fresh", 3) });
  await expect.poll(() => sends).toContain(`update /${LVL}`);
  sends.length = 0;
  await remove(SHARED);

  await expect.poll(() => sends).toContain(`update /${LVL}`);
  await ran(page, "level:3");
  await noReload(page);
});

test("a file back under its old name", async ({ page }) => {
  await boot(page, { [F]: actorFile("f:1", actor("hero@f")) });
  await control(page, level("fresh", 2));
  write({ [R]: actorFile("r:1", actor("hero@r")), [LVL]: level("renamed", 3) });
  await pruned(page, F);
  await remove(F);
  await noReload(page);

  write({ [F]: actorFile("f:2", actor("hero@back")), [LVL]: level("fresh", 4) });
  await ran(page, "level:4");

  await expect.poll(() => enter(page)).toBe("hero@back");
  await noReload(page);
});

test("a dropped actor with its actor import", async ({ page }) => {
  test.setTimeout(90_000);
  for (const edited of [false, true]) {
    for (const order of [
      [F, CHILD],
      [CHILD, F],
    ]) {
      await boot(page, {
        [CHILD]: child(1),
        [F]: parent("f:1", "child", "hero@f"),
        [LVL]: pair("fresh", 1, OLD_IMPORT),
      });
      await control(page, pair("fresh", 2));
      if (edited) {
        write({ [F]: parent("f:2", "child", "hero@f2") });
        await ran(page, "f:2");
      }
      write({
        [CHILD2]: child(2),
        [R]: parent("r:1", "child2", "hero@r"),
        [LVL]: pair("renamed", 3),
      });
      await pruned(page, F);

      for (const file of order) await remove(file);

      await expect.poll(() => loads(page)).toBe(2);
      await waitFrames(page);
      expect(await enter(page)).toBe("bee@2 hero@r");
      expect(reloads()).toEqual(["full-reload child.ts"]);
    }
  }
});

test("a dropped cycle reloads", async ({ page }) => {
  const hero = actorFile("f:1", PLAIN, actor("hero@f"));
  for (const order of [
    [F, CHILD],
    [CHILD, F],
  ]) {
    await boot(page, {
      [CHILD]: 'import "./fresh";\nexport const TAG = "x";\n',
      [F]: `import { TAG } from "./child";\nglobalThis.__c = () => TAG;\n${hero}`,
    });
    await control(page, level("fresh", 2));
    write(moved());
    await ran(page, "level:3");

    for (const [at, file] of order.entries()) {
      await remove(file);
      await expect.poll(() => loads(page)).toBe(at + 2);
    }

    expect(reloads()).toEqual(order.map((file) => `full-reload ${basename(file)}`));
    await waitFrames(page);
    expect(await enter(page)).toBe("hero@r");
    expect(await page.evaluate(() => window.__errors ?? [])).toEqual([]);
  }
});

test("a deleted plugin file", async ({ page }) => {
  await boot(page, { [EXTRA]: EXTRA_PLUGIN });
  await control(page, level("fresh", 2));

  await remove(EXTRA);

  await expect.poll(() => loads(page)).toBe(2);
  await waitFrames(page);
  const told = app?.terminal.filter((line) => line.includes("VITE:HMR_FILE_LIST_CHANGED"));
  expect(told).toHaveLength(1);
});
