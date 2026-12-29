/**
 * @file A package asks for its own message on the page with `showOnPage`: its text, its owner, and
 * when it goes away. A production build holds none of it.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  alerts,
  boot,
  closeApps,
  open,
  PAD,
  placeOf,
  PROBE_FILE,
  save,
  say,
  scene,
} from "./dev-errors-kit";
import type { App } from "./support";

test.afterEach(closeApps);

const MENU = "src/scenes/menu.ts";
const LEVEL = "src/scenes/level.ts";

/** The lines of the dev server that say `swap` was applied. */
const applied = (app: App, swap: string): number =>
  app.terminal.filter((line) => line.includes(`applied ${swap}`)).length;

/** Ask the game for `to` and wait until it is in. */
async function go(page: Page, to: "menu" | "level"): Promise<void> {
  await page.evaluate((name) => (name === "menu" ? window.__goMenu : window.__go)?.(), to);
  await expect.poll(() => page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe(to);
}

const close = (page: Page, text: string): Promise<void> =>
  alerts(page).filter({ hasText: text }).getByRole("button").click();

test("factory", async ({ page }) => {
  const asked = say('message: "bad level\\nsecond line", error: new Error("thrown text")');
  const unasked = 'useEngine().errors.emit({ level: "warning", code: "PACK:Y", message: "no" });';
  const app = await boot(page, {
    files: { [MENU]: scene("menu", `${PAD}  ${asked}\n  ${unasked}`) },
  });
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("scene menu");
  await expect(alerts(page)).toContainText("bad level\nsecond line", { useInnerText: true });
  await expect(alerts(page)).toContainText(placeOf(app, MENU, "thrown text"));
  await expect(alerts(page)).not.toContainText("thrown text");
  // No `error`: no place.
  await save(app, MENU, scene("menu", say('message: "no place here"')));
  await expect(alerts(page)).toContainText("no place here");
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).not.toContainText(MENU);
});

test("owner", async ({ page }) => {
  const twice = `${say('message: "first"')}\n    ${say('message: "from enter"')}`;
  const menu = `import { useActor } from "@gwenjs/core/actor";
import { useSystem } from "@gwenjs/core/scene";
import { Marker } from "../actors/Marker";
import { CounterSystem } from "../systems/Counter";
`;
  const body = `const marker = useActor(Marker);
  useSystem(CounterSystem());
  onEnter(() => {
    marker.spawnOnce();
    ${twice}
  });
  ${say('message: "named", target: { kind: "plugin", id: "p", name: "my:pack" }')}`;
  await boot(page, {
    files: {
      [MENU]: scene("menu", body, menu),
      "src/actors/Marker.ts": `import { useEngine } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";

export const Marker = defineActor(definePrefab([]), () => {
  ${say('message: "from actor"')}
  return {};
});
`,
      "src/systems/Counter.ts": `import { useEngine } from "@gwenjs/core";
import { defineSystem } from "@gwenjs/core/system";

export const CounterSystem = defineSystem("CounterSystem", () => {
  ${say('message: "from system"')}
});
`,
    },
  });
  await expect(alerts(page)).toHaveCount(4);
  for (const [owner, message] of [
    ["scene menu", "from enter"],
    ["actor Marker", "from actor"],
    ["system CounterSystem", "from system"],
    ["plugin my:pack", "named"],
  ]) {
    await expect(alerts(page).filter({ hasText: `${owner}\n${message}` })).toHaveCount(1);
  }
});

test("no owner", async ({ page }) => {
  await boot(page, { files: PROBE_FILE });
  const tell = (message: string, code = "PACK:A", source = "@pack/x") =>
    page.evaluate((event) => window.__say?.(event), {
      code,
      message,
      ...(source === "" ? {} : { source }),
    });
  await tell("one");
  await expect(alerts(page)).toContainText("@pack/x\none", { useInnerText: true });
  await tell("two");
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("two");
  await close(page, "two");
  await tell("two");
  await expect(alerts(page)).toHaveCount(0);
  await tell("three");
  await expect(alerts(page)).toHaveCount(1);
  // Another code of the same source adds one. With no source, the code is the title.
  await tell("other code", "PACK:B");
  await expect(alerts(page)).toHaveCount(2);
  await tell("bare", "PACK:C", "");
  await expect(alerts(page)).toHaveCount(3);
  await expect(alerts(page).last()).toContainText("PACK:C\nbare", { useInnerText: true });
});

test("absent save", async ({ page }) => {
  const menu = scene("menu", say('message: "menu note"'));
  const app = await boot(page, {
    files: { [MENU]: menu, [LEVEL]: scene("level", say('message: "level note"')) },
  });
  await go(page, "level");
  await go(page, "menu");
  await expect(alerts(page)).toHaveCount(2);
  // `level` is not in place: its good save removes its message all the same.
  await save(app, LEVEL, scene("level", ""));
  await expect.poll(() => applied(app, "scene level (0)")).toBe(1);
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("menu note");
  // The new run of `menu` emits it again: shown, though it was closed, and kept when it was not.
  await close(page, "menu note");
  await save(app, MENU, `${menu}// 1\n`);
  await expect.poll(() => applied(app, "scene menu (1)")).toBe(1);
  await expect(alerts(page)).toContainText("menu note");
  await save(app, MENU, `${menu}// 2\n`);
  await expect.poll(() => applied(app, "scene menu (1)")).toBe(2);
  await expect(alerts(page)).toHaveCount(1);
  await save(app, MENU, scene("menu", ""));
  await expect(alerts(page)).toHaveCount(0);
});

test("two exports", async ({ page }) => {
  const emit = say('message: "from scene", error: new Error()');
  const menu = `import { useEngine } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";

export const menu = defineScene("menu", () => {
  const spark = useActor(Spark);
  onEnter(() => {
    spark.spawnOnce();
  });
  ${emit}
});

export const Spark = defineActor(definePrefab([]), () => ({}));
`;
  const app = await boot(page, { files: { [MENU]: menu } });
  await expect(alerts(page)).toContainText("from scene");
  await save(app, MENU, `${menu}// 1\n`);
  await expect.poll(() => applied(app, "actor Spark (1)")).toBe(1);
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("from scene");
});

test("later", async ({ page }) => {
  const level = scene(
    "level",
    `if (window.__levelWrong === "factory") ${say('message: "wrong level"')}
  onEnter(() => {
    if (window.__levelWrong === "enter") throw new Error("enter boom");
  });`,
  );
  await boot(page, { files: { [LEVEL]: level } });
  const wrong = (how: "factory" | "enter" | undefined) =>
    page.evaluate((value) => void (window.__levelWrong = value), how);
  await wrong("factory");
  await go(page, "level");
  await expect(alerts(page)).toContainText("wrong level");
  await go(page, "menu");
  await go(page, "level");
  await expect(alerts(page)).toHaveCount(1);
  await go(page, "menu");
  await wrong(undefined);
  await go(page, "level");
  await expect(alerts(page)).toHaveCount(0);
  // A start that failed, then a good one.
  await go(page, "menu");
  await wrong("enter");
  await page.evaluate(() => window.__go?.());
  await expect(alerts(page)).toContainText("scene level\nenter boom", { useInnerText: true });
  await expect.poll(() => page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("menu");
  await wrong(undefined);
  await go(page, "level");
  await expect(alerts(page)).toHaveCount(0);
});

test("stop", async ({ page }) => {
  await boot(page, { files: PROBE_FILE });
  await page.evaluate(() => window.__say?.({ code: "PACK:A", message: "before stop" }));
  await expect(alerts(page)).toContainText("before stop");
  await page.evaluate(() => window.__stop?.());
  await expect(alerts(page)).toHaveCount(0);
});

/** What only the dev code of the messages carries. */
const MARKS = ["gwen:error-stack", "vite:afterUpdate", "dynamically imported module"];

test("build none", async ({ page, context }) => {
  const files = { [MENU]: scene("menu", say('message: "dev only"')) };
  // The dev page shows it and carries the code: the search of the build below can find it.
  const dev = await open({ files });
  await page.goto(dev.url);
  await expect(alerts(page)).toContainText("dev only");
  const served = await page.evaluate(() =>
    performance.getEntriesByType("resource").map((entry) => entry.name),
  );
  const scripts = await Promise.all(served.map(async (url) => (await fetch(url)).text()));
  expect(MARKS.filter((mark) => !scripts.some((text) => text.includes(mark)))).toEqual([]);

  const script = '<script type="module" src="/@gwenjs/gwen-entry"></script>';
  const html = `<!doctype html><html><body>${script}</body></html>`;
  const built = await open({ files: { ...files, "index.html": html }, built: true });
  const release = await context.newPage();
  const errors: string[] = [];
  release.on("pageerror", (error) => errors.push(error.message));
  await release.goto(built.url);
  await release.waitForLoadState("networkidle");
  await expect(alerts(release)).toHaveCount(0);
  expect(errors).toEqual([]);
  const dist = join(built.root, "dist");
  const bundle = readdirSync(dist, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(join(dist, file), "utf8"));
  expect(bundle.some((text) => text.includes("dev only"))).toBe(true);
  expect(MARKS.filter((mark) => bundle.some((text) => text.includes(mark)))).toEqual([]);
});
