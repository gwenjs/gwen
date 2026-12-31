/**
 * @file A file that asks for a name another file does not have yet: it is read again at each save,
 * applied once it loads, and named meanwhile. Real dev server, real page, real writes.
 */

import { expect, test, type Page } from "@playwright/test";
import { alerts, boot, closeApps, PROBE_FILE, save, scene } from "./dev-errors-kit";
import { loads, type App, type AppOptions } from "./support";

declare global {
  /** What the new and the old code of the files of `late-name.pw.ts` ran. */
  var __lateRan: string[] | undefined;
}

test.afterEach(closeApps);

const MENU = "src/scenes/menu.ts";
const LEVEL = "src/scenes/level.ts";
const SHOP = "src/scenes/shop.ts";
const HERO = "src/actors/hero.ts";
const BOSS = "src/actors/boss.ts";
const LATE = "src/actors/late.ts";
const SYSTEM = "src/systems/late-system.ts";
const ZONE = "src/zones/late-zone.ts";
const LAYOUT = "src/layouts/late-hud.ts";
const LIMIT = "src/util/limit.ts";
const NAMES = "src/util/names.ts";
/** Outside `src/`: a syntax error there still lets the server send its update (gwen#2261 scan). */
const OUTSIDE = "lib/data.ts";

const ran = (what: string): string => `(globalThis.__lateRan ??= []).push(${what});`;

const PREFAB = `import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { Score } from "../components/Score";
const Prefab = definePrefab([{ def: Score, defaults: { value: 1 } }]);
`;
const actor = (name: string, what = `"spawn ${name}"`): string =>
  `export const ${name} = defineActor("${name}", Prefab, () => {\n  ${ran(what)}\n  return {};\n});\n`;
/** A file of definitions only: it accepts its own update, so a save of it names it alone. */
const actors = (...names: string[]): string =>
  `${PREFAB}${names.map((name) => actor(name)).join("")}`;
const HERO_V1 = actors("Hero");
const HERO_FIXED = actors("Hero", "Villain");

/** A scene that spawns `names[0]` of `from` on enter. `head` sits at module scope. */
const level = (version: string, names = ["Hero"], from = "../actors/hero", head = ""): string =>
  `import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { ${names.join(", ")} } from "${from}";
${head}
// Each name is read: an unused import would be stripped.
void [${names.join(", ")}];
export const level = defineScene("level", () => {
  const made = useActor(${names[0]});
  onEnter(() => {
    ${ran(`"level ${version}"`)}
    made.spawn();
  });
});
`;

const shop = (name: string): string =>
  scene("shop", `void ${name};`, `import { ${name} } from "../actors/hero";`);

const lacks = (name: string, file = HERO): string =>
  `The requested module '/${file}' does not provide an export named '${name}'`;
const notAppliedLine = (file: string, reason: string): string =>
  `[GWEN HMR] not applied ${file} — ${reason}`;
const notApplied = (app: App): string[] =>
  app.terminal.filter((line) => line.startsWith("[GWEN HMR] not applied"));
const applied = (app: App, what: string): number =>
  app.terminal.filter((line) => line.startsWith(`[GWEN HMR] applied ${what}`)).length;

/** The watcher can report one write twice, about 100 ms apart: a repair comes after both. */
const settled = (page: Page) => page.waitForTimeout(500);
const code = (page: Page) => page.evaluate(() => globalThis.__lateRan ?? []);
const move = (page: Page, name: string) =>
  page.evaluate((to) => window.__move?.("replace", to), name);

/** The game on the menu, with the hero, the level that spawns it, and `files`. */
async function start(
  page: Page,
  files: Readonly<Record<string, string>> = {},
  options: AppOptions = {},
): Promise<App> {
  const app = await boot(page, {
    ...options,
    files: {
      ...PROBE_FILE,
      [MENU]: scene("menu", ""),
      [HERO]: HERO_V1,
      [LEVEL]: level("v1"),
      ...files,
    },
  });
  return app;
}

/** The same, in the level. */
async function inLevel(page: Page, files?: Readonly<Record<string, string>>): Promise<App> {
  const app = await start(page, files);
  expect(await move(page, "level")).toBe("ok");
  return app;
}

test("late scene, live", async ({ page }) => {
  const app = await inLevel(page);
  await save(app, LEVEL, level("v2", ["Villain"]));
  await expect(alerts(page)).toContainText(lacks("Villain"));

  await settled(page);
  await save(app, HERO, HERO_FIXED);
  await expect.poll(() => code(page)).toContain("level v2");
  await expect.poll(() => code(page)).toContain("spawn Villain");
  await expect(alerts(page)).toHaveCount(0);
  expect(await loads(page)).toBe(1);
});

test("late scene, left then visited", async ({ page }) => {
  const app = await inLevel(page);
  expect(await move(page, "menu")).toBe("ok");
  await save(app, LEVEL, level("v2", ["Villain"]));
  await expect(alerts(page)).toContainText(lacks("Villain"));

  await settled(page);
  await save(app, HERO, HERO_FIXED);
  await expect.poll(() => applied(app, "scene level")).toBe(1);
  expect(await move(page, "level")).toBe("ok");
  expect(await code(page)).toContain("level v2");
  expect(await code(page)).toContain("spawn Villain");
  expect(await loads(page)).toBe(1);
});

/** `kept` asks for `Villain` of the hero: its new code runs once the hero has it. */
async function late(
  page: Page,
  file: string,
  v1: string,
  v2: string,
  level1: string,
  seen: string,
) {
  const app = await inLevel(page, { [file]: v1, [LEVEL]: level1 });
  await save(app, file, v2);
  await expect(alerts(page)).toContainText(lacks("Villain"));
  expect(await code(page)).not.toContain(seen);

  await settled(page);
  await save(app, HERO, HERO_FIXED);
  await expect.poll(() => code(page)).toContain(seen);
  await expect(alerts(page)).toHaveCount(0);
  expect(await loads(page)).toBe(1);
}

const VILLAIN = 'import { Villain } from "../actors/hero";\n';

test("late actor", async ({ page }) => {
  const boss = (version: string, what: string): string =>
    `${PREFAB}${version}${actor("Boss", what)}`;
  await late(
    page,
    BOSS,
    boss("", '"actor v1"'),
    boss('import { Villain } from "./hero";\n', "`actor v2 ${Villain.__actorName__}`"),
    level("v1", ["Boss"], "../actors/boss"),
    "actor v2 Villain",
  );
});

/** A level that runs `body` in its factory, with what `head` imports. */
const holder = (head: string, body: string): string => scene("level", body, head);

test("late system", async ({ page }) => {
  const system = (head: string, what: string): string =>
    `import { defineSystem, onUpdate } from "@gwenjs/core/system";
${head}export const LateSystem = defineSystem("LateSystem", () => {
  let told = false;
  onUpdate(() => {
    if (told) return;
    told = true;
    ${ran(what)}
  });
});
`;
  await late(
    page,
    SYSTEM,
    system("", '"system v1"'),
    system(VILLAIN, "`system v2 ${Villain.__actorName__}`"),
    holder(
      'import { useSystem } from "@gwenjs/core/scene";\nimport { LateSystem } from "../systems/late-system";',
      "useSystem(LateSystem());",
    ),
    "system v2 Villain",
  );
});

test("late zone", async ({ page }) => {
  const zone = (head: string, what: string): string =>
    `import { defineZone } from "@gwenjs/core/zone";
${head}export const LateZone = defineZone("LateZone", {
  area: { x: 0, y: 0, width: 100, height: 100 },
  setup() {
    ${ran(what)}
  },
});
`;
  await late(
    page,
    ZONE,
    zone("", '"zone v1"'),
    zone(VILLAIN, "`zone v2 ${Villain.__actorName__}`"),
    holder(
      'import { LateZone } from "../zones/late-zone";',
      "useZones([LateZone], { focus: () => ({ x: 50, y: 50 }), loadDistance: 20 });",
    ),
    "zone v2 Villain",
  );
});

test("late layout", async ({ page }) => {
  const layout = (head: string, what: string): string =>
    `import { defineLayout } from "@gwenjs/core/actor";
${head}export const LateHud = defineLayout(() => {
  ${ran(what)}
  return {};
});
`;
  await late(
    page,
    LAYOUT,
    layout("", '"layout v1"'),
    layout(VILLAIN, "`layout v2 ${Villain.__actorName__}`"),
    holder(
      'import { useLayout } from "@gwenjs/core/actor";\nimport { LateHud } from "../layouts/late-hud";',
      "const hud = useLayout(LateHud, { lazy: true });\n  onEnter(() => hud.load());",
    ),
    "layout v2 Villain",
  );
});

test("says the file until repaired", async ({ page }) => {
  // A file that accepts its own update and defines nothing: it can lose a name without a reload.
  const names = (...exports: string[]): string =>
    `${exports.map((name) => `export const ${name} = 1;\n`).join("")}import.meta.hot?.accept();\n`;
  const imports = (list: string): string =>
    `import { ${list} } from "../util/names";\nvoid [${list}];`;
  const version = (name: string, list: string): string =>
    level(name, ["Hero"], "../actors/hero", imports(list));
  const app = await inLevel(page, { [NAMES]: names("one"), [LEVEL]: version("v1", "one") });
  const saved = () => app.terminal.filter((line) => line.includes(`/${NAMES}`)).length;
  // Saved once: the URL the level imports, and the message of the browser, hold `?t=`.
  await save(app, NAMES, `${names("one")}// saved\n`);
  await expect.poll(saved).toBeGreaterThan(0);
  const line = notAppliedLine(LEVEL, lacks("two", NAMES));

  await save(app, LEVEL, version("v2", "one, two"));
  await expect(alerts(page)).toContainText(`file ${LEVEL}`);
  await expect(alerts(page)).toContainText(lacks("two", NAMES));
  await expect(alerts(page)).not.toContainText("?t=");
  await expect(alerts(page)).toHaveCount(1);
  await expect.poll(() => notApplied(app)).toEqual([line]);

  await save(app, NAMES, names("one", "two"));
  await expect(alerts(page)).toHaveCount(0);
  await expect.poll(() => applied(app, "scene level")).toBe(1);

  // Broken again: said again.
  const before = saved();
  await save(app, NAMES, names("one"));
  await expect.poll(saved).toBeGreaterThan(before);
  await save(app, LEVEL, version("v3", "one, two"));
  await expect(alerts(page)).toContainText(lacks("two", NAMES));
  await expect.poll(() => notApplied(app)).toEqual([line, line]);
});

test("overlay off, terminal only", async ({ page }) => {
  const config = `import { defineConfig } from "@gwenjs/app";
export default defineConfig({
  mainScene: "menu",
  engine: { maxEntities: 1000 },
  vite: { server: { hmr: { overlay: false } } },
});
`;
  const app = await start(page, { "gwen.config.ts": config });
  await save(app, LEVEL, level("v2", ["Villain"]));
  await expect.poll(() => notApplied(app)).toEqual([notAppliedLine(LEVEL, lacks("Villain"))]);
  await expect(alerts(page)).toHaveCount(0);

  await save(app, HERO, HERO_FIXED);
  await expect.poll(() => applied(app, "scene level")).toBe(1);
  await expect(alerts(page)).toHaveCount(0);
  expect(notApplied(app)).toHaveLength(1);
});

test("still missing, said once", async ({ page }) => {
  const outside = 'import "../../lib/data";';
  const own = "export {};\nimport.meta.hot?.accept();\n";
  const app = await inLevel(page, {
    [OUTSIDE]: own,
    [LEVEL]: level("v1", ["Hero"], "../actors/hero", outside),
  });
  const reads: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === `/${LEVEL}` && url.searchParams.has("t")) reads.push(url.search);
  });
  const updates = (): number => app.sent.filter((kind) => kind === "update").length;
  /**
   * One save: one new read of the level per update, and no more. The watcher can report one write
   * twice, and the server then sends two updates.
   */
  const saveAndRead = async (file: string, text: string): Promise<void> => {
    const before = { reads: reads.length, updates: updates() };
    await save(app, file, text);
    await expect.poll(updates).toBeGreaterThan(before.updates);
    await page.waitForTimeout(1_000);
    expect(reads.length - before.reads).toBe(updates() - before.updates);
  };
  const messages = alerts(page);
  // The browser names `Ghost` first of the two.
  const ghost = notAppliedLine(LEVEL, lacks("Ghost"));
  const broken = level("v2", ["Villain", "Ghost"], "../actors/hero", outside);

  await saveAndRead(LEVEL, broken);
  await saveAndRead(HERO, `${HERO_V1}// 1\n`);
  await expect(messages).toHaveCount(1);
  expect(notApplied(app)).toEqual([ghost]);

  await messages.click();
  await saveAndRead(HERO, `${HERO_V1}// 2\n`);
  await expect(messages).toHaveCount(0);

  // The failed file itself: shown anew, the line not printed again.
  await saveAndRead(LEVEL, `${broken}// again\n`);
  await expect(messages).toContainText(lacks("Ghost"));
  expect(notApplied(app)).toEqual([ghost]);

  // A new reason, from a save of the other file.
  await messages.click();
  const half = actors("Hero", "Ghost");
  await saveAndRead(HERO, half);
  await expect(messages).toContainText(lacks("Villain"));
  await expect(messages).toHaveCount(1);
  expect(notApplied(app)).toEqual([ghost, notAppliedLine(LEVEL, lacks("Villain"))]);

  // A syntax error in the other file: the message of this one stays.
  await saveAndRead(OUTSIDE, `${own}const = ;\n`);
  await expect(page.locator("vite-error-overlay")).toBeAttached();
  await expect(messages).toContainText(lacks("Villain"));
  expect(notApplied(app)).toHaveLength(2);

  await save(app, OUTSIDE, own);
  await save(app, HERO, actors("Hero", "Villain", "Ghost"));
  await expect.poll(() => code(page)).toContain("level v2");
  await expect(messages).toHaveCount(0);
  expect(await loads(page)).toBe(1);
});

test("a chain of two late files", async ({ page }) => {
  const app = await inLevel(page, {
    [LATE]: actors("Boss"),
    [LEVEL]: level("v1", ["Boss"], "../actors/late"),
  });
  const lateV2 = `${PREFAB}import { Villain } from "./hero";\n${actor("Boss")}${actor("Minion", "`minion ${Villain.__actorName__}`")}`;
  await save(app, LATE, lateV2);
  await expect(alerts(page)).toContainText(lacks("Villain"));
  await save(app, LEVEL, level("v2", ["Minion"], "../actors/late"));
  await expect(alerts(page)).toHaveCount(2);

  await settled(page);
  await save(app, HERO, HERO_FIXED);
  await expect.poll(() => code(page)).toContain("level v2");
  await expect.poll(() => code(page)).toContain("minion Villain");
  await expect(alerts(page)).toHaveCount(0);
  expect(await loads(page)).toBe(1);
});

test("two kept, one repaired", async ({ page }) => {
  const app = await inLevel(page, { [SHOP]: scene("shop", "") });
  await save(app, LEVEL, level("v2", ["Villain"]));
  await expect(alerts(page)).toHaveCount(1);
  await save(app, SHOP, shop("Ghost"));
  await expect(alerts(page)).toHaveCount(2);

  await settled(page);
  await save(app, HERO, HERO_FIXED);
  await expect.poll(() => code(page)).toContain("level v2");
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText(`file ${SHOP}`);
  await expect(alerts(page)).toContainText(lacks("Ghost"));
});

test("late throw", async ({ page }) => {
  const limit = (value: number): string =>
    `export const limit = ${value};\nimport.meta.hot?.accept();\n`;
  const check = 'if (limit < 2) throw new Error("limit " + limit);';
  const thrown = level("v2", ["Hero"], "../actors/hero", check).replace(
    "import { Hero }",
    'import { limit } from "../util/limit";\nimport { Hero }',
  );
  const app = await inLevel(page, { [LIMIT]: limit(1) });
  await save(app, LEVEL, thrown);
  await expect(alerts(page)).toContainText("limit 1");

  await settled(page);
  await save(app, LIMIT, limit(2));
  await expect.poll(() => code(page)).toContain("level v2");
  await expect(alerts(page)).toHaveCount(0);
  expect(notApplied(app)).toEqual([notAppliedLine(LEVEL, "limit 1")]);
  expect(await loads(page)).toBe(1);
});

test("repaired in the failed file", async ({ page }) => {
  const app = await inLevel(page);
  await save(app, LEVEL, level("v2", ["Villain"]));
  await expect(alerts(page)).toContainText(lacks("Villain"));
  await save(app, LEVEL, level("v3"));
  await expect.poll(() => code(page)).toContain("level v3");
  await expect(alerts(page)).toHaveCount(0);
  expect(await loads(page)).toBe(1);
});

test("an actor file with another export", async ({ page }) => {
  const mixed = (hero: string): string => `${hero}export const HERO_HP = 10;\n`;
  const app = await inLevel(page, { [HERO]: mixed(HERO_V1) });
  await save(app, LEVEL, level("v2", ["Villain"]));
  await expect(alerts(page)).toContainText(lacks("Villain"));
  await save(app, HERO, mixed(HERO_FIXED));
  await expect.poll(() => code(page)).toContain("level v2");
  await expect(alerts(page)).toHaveCount(0);
  expect(await loads(page)).toBe(1);
});

test("closed, another export in the other file", async ({ page }) => {
  // Such an actor file does not accept its own update: Vite names the level in its update.
  const mixed = (hero: string): string => `${hero}export const HERO_HP = 10;\n`;
  const app = await inLevel(page, { [HERO]: mixed(HERO_V1) });
  const broken = level("v2", ["Villain"]);
  await save(app, LEVEL, broken);
  await expect(alerts(page)).toContainText(lacks("Villain"));
  await alerts(page).click();

  await settled(page);
  let reads = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === `/${LEVEL}` && url.searchParams.has("t")) reads += 1;
  });
  await save(app, HERO, `${mixed(HERO_V1)}// saved\n`);
  await expect.poll(() => reads).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(0);

  // The failed file itself: shown anew.
  await save(app, LEVEL, `${broken}// again\n`);
  await expect(alerts(page)).toContainText(lacks("Villain"));
});

test("a syntax error stays with Vite", async ({ page }) => {
  const app = await inLevel(page, {
    [OUTSIDE]: "export {};\n",
    [LEVEL]: level("v1", ["Hero"], "../actors/hero", 'import "../../lib/data";'),
  });
  await save(app, OUTSIDE, "const = ;\n");
  await expect(page.locator("vite-error-overlay")).toBeAttached();
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(0);

  await save(app, HERO, `${HERO_V1}// saved\n`);
  await expect.poll(() => applied(app, "actor Hero")).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  await expect(alerts(page)).toHaveCount(0);
  expect(notApplied(app)).toEqual([]);
  expect(await loads(page)).toBe(1);
});
