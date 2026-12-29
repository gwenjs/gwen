/**
 * @file A failure of the game shows on the page in dev, with the line of the author's source, goes
 * away when it is repaired, and a broken first load starts again on the next save.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  consoleLines,
  countLoads,
  frameCount,
  loads,
  openApp,
  waitFrames,
  type App,
  type AppOptions,
} from "./support";

declare global {
  interface Window {
    __emit?: (event: {
      level: "warning" | "error" | "fatal";
      code: string;
      source: string;
      message: string;
      thrown: boolean;
    }) => void;
    __stop?: () => void;
    __raw?: () => void;
    __events?: number;
    __clicks?: number;
    __keys?: number;
    __xss?: number;
    __boomLevel?: () => void;
    __boomExtra?: () => void;
  }
}

const apps: App[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

/** A plugin of the app: what a test needs to reach in the game. */
const PROBE = `
import { useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";

export default definePlugin(() => ({
  name: "dev-errors:probe",
  setup() {
    const engine = useEngine();
    engine.errors.on(() => {
      window.__events = (window.__events ?? 0) + 1;
    });
    window.__emit = ({ thrown, message, ...event }) => {
      engine.errors.emit({ ...event, message, ...(thrown ? { error: new Error(message) } : {}) });
    };
    window.__stop = () => void engine.stop();
    window.__raw = () => {
      globalThis.__factoryEngine.hooks.hook("engine:update", () => {
        throw new Error("raw boom");
      });
    };
    window.addEventListener("click", () => {
      window.__clicks = (window.__clicks ?? 0) + 1;
    });
    window.addEventListener("keydown", () => {
      window.__keys = (window.__keys ?? 0) + 1;
    });
  },
}));
`;

const PROBE_FILE = { "src/plugins/dev-errors-probe.ts": PROBE };

/** A `menu` scene that does `body` when it enters. */
const menuThat = (
  body: string,
): string => `import { defineScene, onEnter } from "@gwenjs/core/scene";

export const menu = defineScene("menu", () => {
  onEnter(() => {
    ${body}
  });
});
`;

const BROKEN_MENU = { "src/scenes/menu.ts": menuThat('throw new Error("load boom");') };

/** `server.hmr.overlay: false`, as a game writes it. */
const NO_OVERLAY = `import { defineConfig } from "@gwenjs/app";
import { maxEntities } from "./src/cfg/limits";

export default defineConfig({
  mainScene: "menu",
  engine: { maxEntities },
  vite: { server: { hmr: { overlay: false } } },
});
`;

/** Types and blank lines before a throw: the served line is then not the source line. */
const PAD = "type Unused = {\n      a: number;\n      b: string;\n    };\n\n\n\n\n    ";

const alerts = (page: Page) => page.getByRole("alert");

async function open(options: AppOptions = {}): Promise<App> {
  const app = await openApp(options);
  apps.push(app);
  return app;
}

/** A running game, its loads counted. */
async function boot(page: Page, options: AppOptions = {}): Promise<App> {
  const app = await open(options);
  await countLoads(page);
  await page.goto(app.url);
  await waitFrames(page);
  return app;
}

/** The watcher of Vite (chokidar) drops a second `change` of a path for this long. */
const WATCHER_THROTTLE_MS = 50;

/**
 * Save `file` of `app` so that the watcher takes it. Without the wait a save right after the page
 * showed the one before is lost where the file events are fast (Linux). The dev server runs in this
 * process: a timer as long as the watcher's, set after its own, ends after it.
 */
async function edit(app: App, file: string, change: (text: string) => string): Promise<void> {
  await new Promise((done) => setTimeout(done, WATCHER_THROTTLE_MS));
  app.edit(file, change);
}

/** Save `file` with `at` replaced by `by`. Returns the save that puts the text back. */
async function save(app: App, file: string, at: string, by: string): Promise<() => Promise<void>> {
  let original = "";
  await edit(app, file, (text) => {
    original = text;
    return text.replace(at, by);
  });
  return () => edit(app, file, () => original);
}

/** The 1-based line of `needle` in the source of `file`. */
function lineOf(app: App, file: string, needle: string): number {
  const lines = readFileSync(join(app.root, file), "utf8").split("\n");
  return lines.findIndex((line) => line.includes(needle)) + 1;
}

async function framesGoOn(page: Page): Promise<void> {
  await waitFrames(page, (await frameCount(page)) + 20);
}

/** The one message of `kind name`, with `message` and the source line of `message` in `file`. */
async function expectPlace(
  page: Page,
  app: App,
  owner: string,
  message: string,
  file: string,
): Promise<void> {
  const line = lineOf(app, file, message);
  expect(line).toBeGreaterThan(0);
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText(owner);
  await expect(alerts(page)).toContainText(message);
  await expect(alerts(page)).toContainText(`${file}:${line}`);
  const served = await (await fetch(`${app.url}${file}`)).text();
  const servedLine = served.split("\n").findIndex((text) => text.includes(message)) + 1;
  expect(servedLine).not.toBe(line);
}

async function expectRepaired(page: Page): Promise<void> {
  await expect(alerts(page)).toHaveCount(0);
  await framesGoOn(page);
  expect(await loads(page)).toBe(1);
}

test("scene factory line", async ({ page }) => {
  const app = await boot(page);
  const at = "const marker = useActor(Marker);";
  const repair = await save(
    app,
    "src/scenes/menu.ts",
    at,
    `${PAD}throw new Error("factory boom");\n  ${at}`,
  );
  await expectPlace(page, app, "scene menu", "factory boom", "src/scenes/menu.ts");
  await repair();
  await expectRepaired(page);
});

test("onEnter line", async ({ page }) => {
  const app = await boot(page);
  const at = 'globalThis.__sceneEnter = "v1";';
  const repair = await save(app, "src/scenes/menu.ts", at, `${PAD}throw new Error("enter boom");`);
  await expectPlace(page, app, "scene menu", "enter boom", "src/scenes/menu.ts");
  await repair();
  await expectRepaired(page);
});

test("actor factory, two live, one element", async ({ page }) => {
  const app = await boot(page);
  const at = "const id = String(useEntityId());";
  const repair = await save(
    app,
    "src/actors/Marker.ts",
    at,
    `${PAD}throw new Error("actor boom");\n    ${at}`,
  );
  await expect
    .poll(() => app.terminal.join("\n"))
    .toContain("not applied actor Marker (0 applied, 2 failed)");
  await expectPlace(page, app, "actor Marker", "actor boom", "src/actors/Marker.ts");
  await repair();
  await expectRepaired(page);
});

test("package fatal only", async ({ page }) => {
  await boot(page, { files: PROBE_FILE });
  await page.evaluate(() => {
    const thrown = true;
    window.__emit?.({ level: "error", code: "GAME:X", source: "a", message: "game error", thrown });
    window.__emit?.({ level: "warning", code: "CORE:X", source: "b", message: "warned", thrown });
    window.__emit?.({
      level: "error",
      code: "CORE:X",
      source: "c",
      message: "nothing thrown",
      thrown: false,
    });
    window.__emit?.({ level: "error", code: "CORE:X", source: "d", message: "core error", thrown });
  });
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("core error");
  await page.evaluate(() => {
    window.__emit?.({
      level: "fatal",
      code: "GAME:X",
      source: "e",
      message: "game fatal",
      thrown: false,
    });
  });
  await expect(alerts(page)).toHaveCount(2);
  await expect(alerts(page).last()).toContainText("game fatal");
});

test("factory, onEnter, good save: 1, 1, 0", async ({ page }) => {
  const app = await boot(page);
  const marker = "const marker = useActor(Marker);";
  let good = "";
  await edit(app, "src/scenes/menu.ts", (text) => {
    good = text;
    return text.replace(marker, `throw new Error("factory boom");\n  ${marker}`);
  });
  await expect(alerts(page)).toContainText("factory boom");
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("scene menu");
  // The next save builds, then throws in `onEnter`: the same owner, so its message takes the place.
  await edit(app, "src/scenes/menu.ts", () =>
    good.replace('globalThis.__sceneEnter = "v1";', 'throw new Error("enter boom");'),
  );
  await expect(alerts(page)).toContainText("enter boom");
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("scene menu");
  await edit(app, "src/scenes/menu.ts", () => good);
  await expectRepaired(page);
});

test("scene onUpdate, then onEnter: 1, 1, 0", async ({ page }) => {
  const app = await boot(page);
  const at = 'globalThis.__sceneEnter = "v1";';
  const hook = 'onUpdate(() => {\n    throw new Error("update boom");\n  });\n  ';
  let good = "";
  await edit(app, "src/scenes/menu.ts", (text) => {
    good = text;
    const scene = text.replace("onEnter(async", `${hook}onEnter(async`);
    return `import { onUpdate } from "@gwenjs/core/system";\n${scene}`;
  });
  await expect(alerts(page)).toContainText("update boom");
  await expect(alerts(page)).toContainText("scene menu");
  await expect(alerts(page)).toHaveCount(1);
  await edit(app, "src/scenes/menu.ts", () => good.replace(at, 'throw new Error("enter boom");'));
  await expect(alerts(page)).toContainText("enter boom");
  await expect(alerts(page)).toContainText("scene menu");
  await expect(alerts(page)).toHaveCount(1);
  await edit(app, "src/scenes/menu.ts", () => good);
  await expectRepaired(page);
});

test("raw engine:update hook throws: many events, one element, stays closed", async ({ page }) => {
  await boot(page, { files: PROBE_FILE });
  await page.evaluate(() => window.__raw?.());
  await expect.poll(() => page.evaluate(() => window.__events ?? 0)).toBeGreaterThan(5);
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("raw boom");
  await alerts(page).getByRole("button").click();
  await expect(alerts(page)).toHaveCount(0);
  const events = await page.evaluate(() => window.__events ?? 0);
  await expect.poll(() => page.evaluate(() => window.__events ?? 0)).toBeGreaterThan(events + 20);
  await expect(alerts(page)).toHaveCount(0);
});

test("system throws: one message, frames go on, click and key reach the game", async ({ page }) => {
  const counter = `import { defineSystem, onUpdate } from "@gwenjs/core/system";

export const CounterSystem = defineSystem("CounterSystem", () => {
  onUpdate(() => {
    throw new Error("system boom");
  });
});
`;
  await boot(page, { files: { ...PROBE_FILE, "src/systems/Counter.ts": counter } });
  await expect(alerts(page)).toContainText("system CounterSystem");
  await expect(alerts(page)).toContainText("system boom");
  await framesGoOn(page);
  await expect(alerts(page)).toHaveCount(1);
  await page.mouse.click(400, 500);
  await page.keyboard.press("a");
  expect(await page.evaluate(() => [window.__clicks, window.__keys])).toEqual([1, 1]);
});

test("save of an absent scene clears it", async ({ page }) => {
  const level = `import { defineScene, onEnter } from "@gwenjs/core/scene";

export const level = defineScene("level", () => {
  onEnter(() => {
    throw new Error("level boom");
  });
});
`;
  const app = await boot(page, { files: { "src/scenes/level.ts": level } });
  await page.evaluate(() => window.__go?.());
  await expect(alerts(page)).toContainText("level boom");
  await expect(alerts(page)).toContainText("scene level");
  await page.evaluate(() => window.__goMenu?.());
  await expect.poll(() => page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("menu");
  await expect(alerts(page)).toHaveCount(1);
  await edit(app, "src/scenes/menu.ts", (text) => `${text}// saved\n`);
  await expect.poll(() => app.terminal.join("\n")).toContain("applied scene menu (1)");
  await framesGoOn(page);
  await expect(alerts(page)).toHaveCount(1);
  await edit(app, "src/scenes/level.ts", (text) =>
    text.replace('throw new Error("level boom");', ""),
  );
  await expect.poll(() => app.terminal.join("\n")).toContain("applied scene level (0)");
  await expectRepaired(page);
});

/** A `Forest` zone of `zone-hmr-app` whose setup does `body`. */
const forestThat = (body: string): string => `export const Forest = defineZone("Forest", {
  area: { x: 0, y: 0, width: 100, height: 100 },
  setup() {
    ${body}
  },
});
`;

test("a failed zone: one message, gone after the good save", async ({ page }) => {
  const app = await open({
    fixture: "zone-hmr-app",
    files: { "src/zones/forest.ts": forestThat('throw new Error("zone boom");') },
  });
  await page.goto(app.url);
  await expect(alerts(page)).toContainText("zone Forest");
  // A zone rebuilt by a save reports under another `source`: the same owner.
  await edit(app, "src/zones/forest.ts", () => forestThat('throw new Error("swap boom");'));
  await expect(alerts(page)).toContainText("swap boom");
  await expect(alerts(page)).toContainText("zone Forest");
  await expect(alerts(page)).toHaveCount(1);
  await edit(app, "src/zones/forest.ts", () => forestThat('globalThis.__zoneSetup = "fixed";'));
  await expect.poll(() => page.evaluate(() => globalThis.__zoneSetup)).toBe("fixed");
  await expect(alerts(page)).toHaveCount(0);
});

test("a rejected plugin install: gone after the good save", async ({ page }) => {
  const plug = `import { definePlugin } from "@gwenjs/kit/plugin";

export default definePlugin(() => ({
  name: "my:plug",
  setup() {},
}));
`;
  const app = await boot(page, { files: { "src/plugins/plug.ts": plug } });
  const name = 'name: "my:plug",';
  const by = `${name} requires: { plugins: ["nope"] },`;
  const repair = await save(app, "src/plugins/plug.ts", name, by);
  await expect(alerts(page)).toContainText("my:plug");
  await expect(alerts(page)).toContainText("nope");
  await repair();
  await expect.poll(() => app.terminal.join("\n")).toContain("applied plugin my:plug (1)");
  await expectRepaired(page);
});

test("closed, then a save that still fails: shown again", async ({ page }) => {
  const scene = `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { helper } from "../util/helper";

export const menu = defineScene("menu", () => {
  onEnter(helper);
});
`;
  const helper = (body: string): string => `export function helper(): void {
  ${body}
}
`;
  const file = "src/util/helper.ts";
  const app = await boot(page, { files: { "src/scenes/menu.ts": scene, [file]: helper("") } });
  const close = async (): Promise<void> => {
    await alerts(page).getByRole("button").click();
    await expect(alerts(page)).toHaveCount(0);
  };
  const saveMenu = (): Promise<void> =>
    edit(app, "src/scenes/menu.ts", (text) => `${text}// saved\n`);

  await edit(app, file, () => helper('throw new Error("helper boom");'));
  await expect(alerts(page)).toContainText(`${file}:2`);
  await close();
  // The file of the throw is not the one that accepts the update.
  await saveMenu();
  await expect(alerts(page)).toContainText("helper boom");
  // The same message from a new line: the place follows.
  await edit(app, file, () => helper('\n\n  throw new Error("helper boom");'));
  await expect(alerts(page)).toContainText(`${file}:4`);
  await expect(alerts(page)).toHaveCount(1);
  // A thrown string has no stack.
  await edit(app, file, () => helper('throw "str boom";'));
  await expect(alerts(page)).toContainText("str boom");
  await close();
  await saveMenu();
  await expect(alerts(page)).toContainText("str boom");
  await expect(alerts(page)).toHaveCount(1);
});

test("stop clears; stack save at count 0 keeps", async ({ page }) => {
  // Two functions that throw once, outside the owner of their file: an error of the page.
  const level = `import { defineScene } from "@gwenjs/core/scene";

globalThis.__boomLevel = () => {
  throw new Error("level late");
};

export const level = defineScene("level", () => {});
`;
  const extra = `import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const Extra = defineActor(definePrefab([]), () => ({}));

globalThis.__boomExtra = () => {
  throw new Error("extra late");
};
`;
  const app = await open({
    files: { ...PROBE_FILE, "src/scenes/level.ts": level, "src/actors/Extra.ts": extra },
  });
  await page.goto(app.url);
  await waitFrames(page);
  await page.evaluate(() => setTimeout(() => window.__boomLevel?.()));
  await expect(alerts(page)).toContainText("src/scenes/level.ts:4");
  // No `level` is in place: the save gives a report with count 0.
  await edit(app, "src/scenes/level.ts", (text) => `${text}// saved\n`);
  await expect.poll(() => app.terminal.join("\n")).toContain("applied scene level (0)");
  await framesGoOn(page);
  await expect(alerts(page)).toHaveCount(1);
  await page.evaluate(() => setTimeout(() => window.__boomExtra?.()));
  await expect(alerts(page)).toHaveCount(2);
  // `Extra` is live: the save of the file of the stack runs, so its message goes.
  await edit(app, "src/actors/Extra.ts", (text) => `${text}// saved\n`);
  await expect.poll(() => app.terminal.join("\n")).toContain("applied actor Extra (1)");
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("level late");
  await page.evaluate(() => window.__stop?.());
  await expect(alerts(page)).toHaveCount(0);
});

test("broken first load reloads", async ({ page }) => {
  const app = await open({ files: BROKEN_MENU });
  await countLoads(page);
  const lines = consoleLines(page);
  await page.goto(app.url);
  await expect(alerts(page)).toContainText("load boom");
  await expect(alerts(page)).toContainText("scene menu");
  await expect.poll(() => lines.some((line) => line.includes("[GWEN] Fatal:"))).toBe(true);
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(1);
  await expect(page.locator("pre")).toHaveCount(0);
  expect(await loads(page)).toBe(1);

  await edit(app, "src/scenes/menu.ts", (text) => text.replace("load boom", "second boom"));
  await expect(alerts(page)).toContainText("second boom");
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(1);
  expect(await loads(page)).toBe(2);

  await edit(app, "src/scenes/menu.ts", () => menuThat('globalThis.__sceneEnter = "fixed";'));
  // `loads` reads across the reload: a read of the page during it throws.
  await expect.poll(() => loads(page)).toBe(3);
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEnter)).toBe("fixed");
  await waitFrames(page);
  await expect(alerts(page)).toHaveCount(0);
  expect(await loads(page)).toBe(3);
});

test("text, closes on click", async ({ page }) => {
  await boot(page);
  const field = () =>
    page.evaluate(() => {
      // The game owns its page: it empties `body`, then puts the focus on its own field.
      document.body.textContent = "";
      const input = document.createElement("input");
      input.id = "field";
      document.body.append(input);
      input.focus();
    });
  const boom = (message: string) =>
    page.evaluate((text) => {
      setTimeout(() => {
        throw new Error(text);
      });
    }, message);
  const focused = () => page.evaluate(() => document.activeElement?.id);
  const markup = '<img src=x onerror="window.__xss=1">';

  await field();
  await boom(markup);
  await expect(alerts(page)).toContainText(markup);
  await expect(alerts(page).locator("img")).toHaveCount(0);
  expect(await focused()).toBe("field");
  await field();
  await expect(alerts(page)).toBeVisible();
  await alerts(page).getByRole("button").click();
  await expect(alerts(page)).toHaveCount(0);
  expect(await focused()).toBe("field");

  await boom("second");
  await alerts(page).getByText("second").click();
  await expect(alerts(page)).toHaveCount(0);
  expect(await focused()).toBe("field");
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test("overlay false", async ({ page }) => {
  const app = await open({ files: { ...BROKEN_MENU, "gwen.config.ts": NO_OVERLAY } });
  await countLoads(page);
  const lines = consoleLines(page);
  await page.goto(app.url);
  await expect.poll(() => lines.some((line) => line.includes("[GWEN] Fatal:"))).toBe(true);
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(0);
  await expect(page.locator("pre")).toHaveCount(0);

  // The broken first load still starts again on a save.
  await edit(app, "src/scenes/menu.ts", () => menuThat('globalThis.__sceneEnter = "fixed";'));
  // `loads` reads across the reload: a read of the page during it throws.
  await expect.poll(() => loads(page)).toBe(2);
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEnter)).toBe("fixed");
  expect(await loads(page)).toBe(2);
});

/** What only the code of the message carries. */
const MARK = "gwen:error-stack";

test("build shows only Fatal", async ({ page, context }) => {
  // The dev page carries the code: the search of the build below can find it.
  const dev = await open({ files: BROKEN_MENU });
  await page.goto(dev.url);
  await expect(alerts(page)).toContainText("load boom");
  const served = await page.evaluate(() =>
    performance.getEntriesByType("resource").map((entry) => entry.name),
  );
  const scripts = await Promise.all(served.map(async (url) => (await fetch(url)).text()));
  expect(scripts.some((text) => text.includes(MARK))).toBe(true);

  const script = '<script type="module" src="/@gwenjs/gwen-entry"></script>';
  const html = `<!doctype html><html><body>${script}</body></html>`;
  const built = await open({ files: { ...BROKEN_MENU, "index.html": html }, built: true });
  const release = await context.newPage();
  await release.goto(built.url);
  await expect(release.locator("pre")).toHaveText("[GWEN] Fatal:\nError: load boom");
  await expect(alerts(release)).toHaveCount(0);
  const dist = join(built.root, "dist");
  const bundle = readdirSync(dist, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(join(dist, file), "utf8"));
  expect(bundle.length).toBeGreaterThan(0);
  expect(bundle.filter((text) => text.includes(MARK) || text.includes("gwen:error-place"))).toEqual(
    [],
  );
});
