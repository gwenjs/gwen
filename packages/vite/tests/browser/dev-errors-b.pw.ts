/**
 * @file A throw while a file is read: at the first load, where no engine exists, and after a save,
 * where the game goes on with its old code.
 */

import { expect, test } from "@playwright/test";
import {
  alerts,
  boot,
  closeApps,
  open,
  PAD,
  placeOf,
  PROBE_FILE,
  save,
  scene,
} from "./dev-errors-kit";
import { consoleLines, countLoads, frameCount, loads, waitFrames, type App } from "./support";

test.afterEach(closeApps);

const MENU = "src/scenes/menu.ts";
const LEVEL = "src/scenes/level.ts";
const DATA = "src/util/data.ts";
const OTHER = "src/util/other.ts";

/** A file that only holds data, or throws while it is read. */
const data = (thrown = ""): string =>
  `${PAD}${thrown === "" ? "" : `throw new Error("${thrown}");`}\nexport {};\n`;

const enter = (version: string): string =>
  `onEnter(() => {\n    globalThis.__sceneEnter = "${version}";\n  });`;

const MENU_SCENE = scene("menu", enter("v1"), 'import "../util/data";');

/** `server.hmr.overlay: false`, as a game writes it. */
const NO_OVERLAY = `import { defineConfig } from "@gwenjs/app";
import { maxEntities } from "./src/cfg/limits";

export default defineConfig({
  mainScene: "menu",
  engine: { maxEntities },
  vite: { server: { hmr: { overlay: false } } },
});
`;

const applied = (app: App, swap: string): number =>
  app.terminal.filter((line) => line.includes(`applied ${swap}`)).length;

test("overlay off", async ({ page }) => {
  const app = await open({
    files: {
      ...PROBE_FILE,
      [MENU]: MENU_SCENE,
      [DATA]: data("data boom"),
      "gwen.config.ts": NO_OVERLAY,
    },
  });
  await countLoads(page);
  const thrown: string[] = [];
  page.on("pageerror", (error) => thrown.push(error.message));
  await page.goto(app.url);
  await expect.poll(() => thrown).toContain("data boom");
  await expect(alerts(page)).toHaveCount(0);

  await save(app, DATA, data());
  await expect.poll(() => loads(page)).toBe(2);
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEnter)).toBe("v1");
  await expect(alerts(page)).toHaveCount(0);
  // Nor what a package asks for.
  await page.evaluate(() => window.__say?.({ code: "PACK:A", message: "asked" }));
  await expect(alerts(page)).toHaveCount(0);
});

test("first load throw", async ({ page }) => {
  const app = await open({
    files: { ...PROBE_FILE, [MENU]: MENU_SCENE, [DATA]: data("data boom") },
  });
  await countLoads(page);
  const lines = consoleLines(page);
  await page.goto(app.url);
  await expect(alerts(page)).toContainText("data boom");
  await expect(alerts(page)).toContainText(placeOf(app, DATA, "data boom"));
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(1);
  expect(await loads(page)).toBe(1);

  await save(app, DATA, data("second boom"));
  await expect(alerts(page)).toContainText("second boom");
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(1);
  expect(await loads(page)).toBe(2);

  await save(app, DATA, data());
  await expect.poll(() => loads(page)).toBe(3);
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEnter)).toBe("v1");
  await waitFrames(page);
  await expect(alerts(page)).toHaveCount(0);

  // The engine stopped: a save that throws shows nothing.
  await page.evaluate(() => window.__stop?.());
  await save(app, DATA, data("late boom"));
  await expect.poll(() => lines.some((line) => line.includes("Failed to reload"))).toBe(true);
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(0);
});

test("saved throw", async ({ page }) => {
  const level = scene("level", "", 'import "../util/other";');
  const app = await boot(page, {
    files: { ...PROBE_FILE, [MENU]: MENU_SCENE, [LEVEL]: level, [DATA]: data(), [OTHER]: data() },
  });
  const messages = alerts(page);

  // A file that the scene imports, then a second one.
  await save(app, DATA, data("data boom"));
  await expect(messages).toContainText("data boom");
  await expect(messages).toContainText(placeOf(app, DATA, "data boom"));
  await waitFrames(page, (await frameCount(page)) + 20);
  await save(app, OTHER, data("other boom"));
  await expect(messages).toHaveCount(2);
  await save(app, DATA, data());
  await expect(messages).toHaveCount(1);
  await expect(messages).toContainText("other boom");
  await expect.poll(() => applied(app, "scene menu (1)")).toBe(1);
  await save(app, OTHER, data());
  await expect(messages).toHaveCount(0);

  // The scene file itself: the old code runs, then the good save is applied.
  const boom = `${PAD}throw new Error("menu boom");`;
  await save(app, MENU, `${MENU_SCENE.replace('"v1"', '"v2"')}${boom}\n`);
  await expect(messages).toContainText(placeOf(app, MENU, "menu boom"));
  await expect(messages).toHaveCount(1);
  expect(await page.evaluate(() => globalThis.__sceneEnter)).toBe("v1");
  await save(app, MENU, MENU_SCENE.replace('"v1"', '"v3"'));
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEnter)).toBe("v3");
  await expect(messages).toHaveCount(0);
  await save(app, MENU, MENU_SCENE.replace('"v1"', '"v4"'));
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEnter)).toBe("v4");

  // A plugin of the app, which no scene accepts.
  const probe = "src/plugins/dev-errors-probe.ts";
  const plugin = PROBE_FILE[probe];
  await save(app, probe, `${plugin}${PAD}throw new Error("probe boom");\n`);
  await expect(messages).toContainText("probe boom");
  await expect(messages).toHaveCount(1);
  await save(app, probe, plugin);
  await expect(messages).toHaveCount(0);

  // A syntax error stays with the overlay of Vite.
  await save(app, MENU, `${MENU_SCENE}const = ;\n`);
  await expect(page.locator("vite-error-overlay")).toBeAttached();
  await page.waitForTimeout(1_000);
  await expect(messages).toHaveCount(0);
  expect(await loads(page)).toBe(1);
});

test("another page", async ({ page, context }) => {
  const tool = (version: string): string =>
    `globalThis.__sceneEnter = "${version}";\nimport.meta.hot?.accept();\n`;
  const editor = '<script type="module" src="/src/tools/editor.ts"></script>';
  const app = await boot(page, {
    files: {
      "editor.html": `<!doctype html><html><body>${editor}</body></html>`,
      "src/tools/editor.ts": tool("editor v1"),
    },
  });
  const second = await context.newPage();
  await second.goto(`${app.url}editor.html`);
  const seen = () => second.evaluate(() => globalThis.__sceneEnter);
  await expect.poll(seen).toBe("editor v1");
  const before = await page.evaluate(() => globalThis.__sceneEnter);

  await save(app, "src/tools/editor.ts", tool("editor v2"));
  await expect.poll(seen).toBe("editor v2");
  await page.waitForTimeout(1_000);
  expect(await page.evaluate(() => globalThis.__sceneEnter)).toBe(before);
});
