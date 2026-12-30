/**
 * @file Dev tells an actor moved to another file from a second actor of its name. Real dev server,
 * real page, real writes: two saves can land in one update or in two, so each test waits for what
 * the page ran, never for a time.
 */

import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { Plugin } from "vite";
import { countLoads, frameCount, loads, openApp, waitFrames, type App } from "./support";

declare global {
  interface Window {
    __visit?(name: string): Promise<string>;
    /** The code of each hero a scene spawned. */
    __tags?: unknown[];
    /** The marks of the modules that ran. */
    __ran?: string[];
    /** The module paths Vite pruned. */
    __pruned?: string[];
    /** What the error bus of the engine heard. */
    __errors?: string[];
    __late?(): Promise<string>;
    __twin?(): Promise<string>;
    __spawn?(): unknown;
    __second?(): Promise<void>;
    __useSecond?(twin: boolean): Promise<string>;
    __spawnSecond?(): unknown;
  }
}

const A = "src/actors/a.ts";
const B = "src/actors/b.ts";
const TWIN = "src/actors/twin.ts";

const PREFAB = `import { definePrefab } from "@gwenjs/core/actor";
import { Score } from "./components/Score";
export const Prefab = definePrefab([{ def: Score, defaults: { value: 1 } }]);
`;
const mark = (key: string): string => `(globalThis.__ran ??= []).push("${key}");\n`;
/** An export that is no definition: the file does not accept its own update. */
const PLAIN = "export const HERO_HP = 10;\n";
const actor = (tag: string, name = "hero", binding = "Hero"): string =>
  `export const ${binding} = defineActor("${name}", Prefab, () => ({ tag: "${tag}" }));\n`;
const BEE = actor("bee", "bee", "Bee");
const actorFile = (key: string, ...parts: string[]): string =>
  `import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
${mark(key)}${parts.join("")}`;

/** `tag` of the instance `spawn` makes of `binding`. */
const tagOf = (spawn: string, binding = "Hero"): string =>
  `${binding}._instances.get(${spawn})?.api?.tag`;
const record = (spawn: string, binding = "Hero"): string =>
  `(globalThis.__tags ??= []).push(${tagOf(spawn, binding)})`;

/** A scene that spawns `binding` of `actors/<from>` on enter. `extra` sits at module scope. */
const scene = (name: string, from: string, version = 1, binding = "Hero", extra = ""): string =>
  `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { ${binding} } from "../actors/${from}";
${mark(`${name}:${version}`)}${extra}
export const ${name} = defineScene("${name}", () => {
  const handle = useActor(${binding});
  onEnter(() => void ${record("handle.spawn()", binding)});
});
`;
const menu = (version = 1): string => `import { defineScene } from "@gwenjs/core/scene";
${mark(`menu:${version}`)}export const menu = defineScene("menu", () => {});
`;

const probe = (
  navigation: boolean,
): string => `import { createEngine, useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";
import * as glue from "@gwenjs/core/wasm/light-dev/factory";
const say = (error) => \`\${error?.code} \${error?.message} \${error?.hint ?? ""}\`;
globalThis.__try = async (run) => {
  try {
    await run();
    return "ok";
  } catch (error) {
    return say(error);
  }
};
export default definePlugin(() => ({
  name: "hmr:probe",
  setup() {
    const engine = useEngine();
    globalThis.__engine = engine;
    engine.errors.on((event) => void (globalThis.__errors ??= []).push(say(event.error)));
    ${navigation ? 'window.__visit = (name) => globalThis.__try(() => engine.inject("scenes").replace(name));' : ""}
    window.__second = async () => {
      globalThis.__two = await createEngine({ maxEntities: 100, glue });
      await globalThis.__two.startExternal();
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

// gwen#2261: \`features: { sceneNavigation: false }\` does not start in dev: the define is set by hand.
const LEAN: Plugin = {
  name: "test-lean",
  config: () => ({ define: { __GWEN_SCENE_NAV__: "false" } }),
};

let app: App | undefined;
/** The files the server handled a change of, in order. */
const handled: string[] = [];
const HANDLED: Plugin = {
  name: "test-handled",
  hotUpdate({ file }) {
    if (this.environment.name === "client") handled.push(file);
  },
};

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  handled.length = 0;
});

/** The app with `files`, on the menu, or on `main`. `lean`: built with `sceneNavigation` off. */
async function boot(
  page: Page,
  files: Readonly<Record<string, string>>,
  { main = "menu", lean = false } = {},
): Promise<void> {
  await app?.close();
  app = await openApp({
    without: [
      "src/actors/Extra.ts",
      "src/actors/Marker.ts",
      "src/layouts/Hud.ts",
      "src/systems/Counter.ts",
    ],
    files: {
      "gwen.config.ts": `import { defineConfig } from "@gwenjs/app";
export default defineConfig({ mainScene: "${main}", engine: { maxEntities: 1000 } });
`,
      "src/prefab.ts": PREFAB,
      "src/plugins/probe.ts": probe(!lean),
      "src/scenes/menu.ts": menu(),
      ...files,
    },
    extraPlugins: lean ? [HANDLED, LEAN] : [HANDLED],
  });
  await page.goto(app.url);
  await waitFrames(page);
}

function write(files: Readonly<Record<string, string>>): void {
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(app?.root ?? "", file), text);
}

const changes = (file: string): number =>
  handled.filter((each) => each.endsWith(`/${file}`)).length;

/** One write, then wait until the server handled it: the next write is another change. */
async function saveAlone(file: string, text: string): Promise<void> {
  const before = changes(file);
  write({ [file]: text });
  await expect.poll(() => changes(file)).toBeGreaterThan(before);
}

/** `a.ts` alone, then the rest: saved after the page dropped it, it has no importer and Vite reloads. */
async function saveOldFirst({
  [A]: old,
  ...rest
}: typeof MOVE & Readonly<Record<string, string>>): Promise<void> {
  await saveAlone(A, old);
  write(rest);
}

const ran = (page: Page, key: string) =>
  page.waitForFunction((each) => window.__ran?.includes(each) === true, key);
/** The line of the next swap of `what`, applied or not: a module runs before its code is in. */
const swapped = (page: Page, what: string) =>
  page.waitForEvent("console", (m) => m.text().includes(`applied ${what}`));
const pruned = (page: Page, file: string) =>
  page.waitForFunction((each) => window.__pruned?.includes(each) === true, `/${file}`);

/** Enter `name` from the menu: the code of the actor it spawned, or why it was refused. */
function enter(page: Page, name = "level"): Promise<string> {
  return page.evaluate(async (to) => {
    await window.__visit?.("menu");
    window.__tags = [];
    const result = await window.__visit?.(to);
    // A zone builds some frames after the scene entered.
    for (let frame = 0; result === "ok" && frame < 120 && window.__tags.length === 0; frame += 1) {
      await new Promise(requestAnimationFrame);
    }
    return result === "ok" ? String(window.__tags.at(-1)) : String(result);
  }, name);
}

/** `result` refuses a second actor, and names each file. */
function expectRefused(result: unknown, ...files: string[]): void {
  expect(result).toContain("CORE:ACTOR_NAME_DUPLICATE");
  for (const file of files) expect(result).toContain(file);
}

/** A third file defines the hero too: the scene `other` asks for it and is refused. */
async function thirdFileRefused(page: Page, from: string): Promise<void> {
  expectRefused(await enter(page, "other"), from, TWIN);
}

const THIRD = {
  [TWIN]: actorFile("twin:1", actor("hero@twin")),
  "src/scenes/other.ts": scene("other", "twin"),
};

/** The hero in `a.ts`, the level that spawns it, and the third file. */
const ONE = {
  [A]: actorFile("a:1", PLAIN, actor("hero@a")),
  "src/scenes/level.ts": scene("level", "a"),
  ...THIRD,
};
/** `a.ts` and `b.ts`, which the shop imports for another actor. */
const GAME = {
  ...ONE,
  [B]: actorFile("b:1", BEE),
  "src/scenes/shop.ts": scene("shop", "b", 1, "Bee"),
};
/** The hero leaves `a.ts` for `b.ts`. */
const MOVE = {
  [A]: actorFile("a:2", PLAIN),
  [B]: actorFile("b:2", BEE, actor("hero@b")),
  "src/scenes/level.ts": scene("level", "b", 2),
};

test("after any save", async ({ page }) => {
  await boot(page, { ...ONE, "src/scenes/shop.ts": scene("shop", "twin") });
  expect(await enter(page)).toBe("hero@a");

  write({ "src/scenes/menu.ts": menu(2) });
  await ran(page, "menu:2");
  expectRefused(await enter(page, "shop"), A, TWIN);

  write({ "src/scenes/level.ts": scene("level", "a", 2) });
  await ran(page, "level:2");
  expect(await enter(page)).toBe("hero@a");
  expectRefused(await enter(page, "shop"), A, TWIN);

  write({ [A]: actorFile("a:2", PLAIN, actor("hero@a2")) });
  await ran(page, "a:2");
  await expect.poll(() => enter(page)).toBe("hero@a2");
  expectRefused(await enter(page, "shop"), A, TWIN);
});

test("live scene", async ({ page }) => {
  await boot(page, { ...ONE, "src/scenes/shop.ts": scene("shop", "a") }, { main: "level" });

  write({ "src/scenes/level.ts": scene("level", "twin", 2) });

  await ran(page, "level:2");
  await expect
    .poll(() => page.evaluate(() => window.__errors?.join("\n") ?? ""))
    .toContain("CORE:ACTOR_NAME_DUPLICATE");
  expectRefused(await page.evaluate(() => window.__errors?.join("\n")), A, TWIN);
  expect(await enter(page, "shop")).toBe("hero@a");
});

/** A hero whose `onStart` spawns the bullet of `actors/<from>`. */
const shooter = (from: string, version: number, options = ""): string =>
  `import { defineActor, onStart, useActor } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
import { Bullet } from "./${from}";
${mark(`hero:${version}`)}export const Hero = defineActor("hero", Prefab, () => {
  const bullet = useActor(Bullet);
  onStart(() => void bullet.spawn());
  return { tag: "hero>${from}" };
}${options});
`;
const bullet = (tag: string): string => actor(tag, "bullet", "Bullet");
const SHOOTING = {
  "src/actors/bullet.ts": actorFile("bullet:1", PLAIN, bullet("bullet@a")),
  "src/actors/twin-bullet.ts": actorFile("twin-bullet:1", bullet("bullet@twin")),
  "src/scenes/level.ts": scene("level", "hero"),
  // It keeps `bullet.ts` imported: a file nothing imports is pruned, and its actor has moved.
  "src/scenes/shop.ts": scene("shop", "bullet", 1, "Bullet"),
};

test("deps swap", async ({ page }) => {
  await boot(page, { ...SHOOTING, "src/actors/hero.ts": shooter("bullet", 1) });
  expect(await enter(page)).toBe("hero>bullet");
  await page.evaluate(() => window.__visit?.("menu"));

  const applied = swapped(page, "actor hero");
  write({ "src/actors/hero.ts": shooter("twin-bullet", 2) });
  await applied;

  expect(await enter(page, "shop")).toBe("bullet@a");
  expectRefused(await enter(page), "src/actors/bullet.ts", "src/actors/twin-bullet.ts");
});

test("live deps", async ({ page }) => {
  // The build finds the bullet of a factory; `deps:` names it.
  for (const options of ["", ", { deps: [Bullet] }"]) {
    const hero = shooter("bullet", 1, options);
    await boot(page, { ...SHOOTING, "src/actors/hero.ts": hero }, { main: "level" });
    const errors = () => page.evaluate(() => window.__errors?.join("\n") ?? "");

    write({ "src/actors/hero.ts": shooter("twin-bullet", 2, options) });
    await ran(page, "hero:2");

    await expect.poll(errors).toContain("CORE:ACTOR_");
    expectRefused(await errors(), "src/actors/bullet.ts", "src/actors/twin-bullet.ts");
    expect(await errors()).not.toContain("CORE:ACTOR_PLUGIN_NOT_READY");
  }
});

/** A lean level: it spawns the hero of `from`, and hands the page a late `use()` of it and of the third file. */
const leanLevel = (from: string, version = 1, spawns = true): string =>
  `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { Hero } from "../actors/${from}";
import { Hero as Twin } from "../actors/twin";
${mark(`level:${version}`)}window.__late = () => globalThis.__try(() => globalThis.__engine.use(Hero.plugin));
window.__twin = () => globalThis.__try(() => globalThis.__engine.use(Twin.plugin));
window.__spawn = () => globalThis.__engine.run(() => ${tagOf("Hero._plugin.spawn()")});
export const level = defineScene("level", () => {
  ${spawns ? `const handle = useActor(Hero);\n  onEnter(() => void ${record("handle.spawn()")});` : ""}
});
`;
const lean = (spawns: boolean) => ({
  [A]: actorFile("a:1", PLAIN, actor("hero@a")),
  [TWIN]: actorFile("twin:1", actor("hero@twin")),
  "src/scenes/level.ts": leanLevel("a", 1, spawns),
});
const leanMove = (spawns: boolean) => ({
  [A]: actorFile("a:2", PLAIN),
  [B]: actorFile("b:1", actor("hero@b")),
  "src/scenes/level.ts": leanLevel("b", 2, spawns),
});

test("lean two files", async ({ page }) => {
  await countLoads(page);
  await boot(page, lean(true), { main: "level", lean: true });

  expectRefused(await page.evaluate(() => window.__twin?.()), A, TWIN);
  expect(await loads(page)).toBe(1);
});

test("second by save", async ({ page }) => {
  await boot(page, {
    [A]: actorFile("a:1", PLAIN, actor("hero@a")),
    "src/scenes/level.ts": scene("level", "a"),
    "src/scenes/shop.ts": scene("shop", "a"),
  });
  expect(await enter(page, "shop")).toBe("hero@a");
  expect(await enter(page)).toBe("hero@a");
  await page.evaluate(() => window.__visit?.("menu"));

  const applied = swapped(page, "scene level");
  write({
    [TWIN]: actorFile("twin:1", actor("hero@twin")),
    "src/scenes/level.ts": scene("level", "twin", 2),
  });
  await applied;

  const result = await enter(page);
  expectRefused(result, A, TWIN);
  expect(result).not.toContain("CORE:ACTOR_PLUGIN_NOT_READY");
});

test("saved together", async ({ page }) => {
  await countLoads(page);
  for (const shared of [false, true]) {
    // Shared: the shop imports the constant of `a.ts` too, so `a.ts` runs again instead of leaving.
    const shop = scene(
      "shop",
      "b",
      1,
      "Bee",
      shared ? `import { HERO_HP } from "../actors/a";\nwindow.__hp = HERO_HP;\n` : "",
    );
    await boot(page, { ...GAME, "src/scenes/shop.ts": shop });
    expect(await enter(page)).toBe("hero@a");
    await page.evaluate(() => window.__visit?.("menu"));

    const booted = await loads(page);
    const saves = changes(A);
    // The server drops `a.ts` when it serves the new level: held until it handled `a.ts`, or Vite reloads.
    await page.route(/\/scenes\/level\.ts\?/, async (route) => {
      await expect.poll(() => changes(A)).toBeGreaterThan(saves);
      await route.continue();
    });

    const applied = swapped(page, "scene level");
    write(MOVE);
    await applied;

    expect(await enter(page)).toBe("hero@b");
    await thirdFileRefused(page, B);
    expect(await loads(page)).toBe(booted);
  }
});

test("one by one", async ({ page }) => {
  // Each order of ACTOR-MOVE.md, each on its own page: a file the page dropped reloads it at its
  // next save. The last order is right only while the level alone imports `a.ts`.
  for (const order of ["new old scene", "old new scene", "old scene new", "new scene old"]) {
    await boot(page, { ...ONE, [B]: actorFile("b:1", PLAIN) });
    expect(await enter(page)).toBe("hero@a");
    await page.evaluate(() => window.__visit?.("menu"));

    const saves: Record<string, readonly [string, string]> = {
      old: [A, actorFile("a:2", PLAIN)],
      new: [B, actorFile("b:2", PLAIN, actor("hero@b"))],
      scene: ["src/scenes/level.ts", scene("level", "b", 2)],
    };
    for (const step of order.split(" ")) {
      const save = saves[step];
      if (save === undefined) throw new Error(`no save ${step}`);
      await saveAlone(...save);
      // What a player does between two saves.
      await enter(page);
    }

    await expect.poll(() => enter(page), order).toBe("hero@b");
    await thirdFileRefused(page, B);
  }
});

test("elsewhere", async ({ page }) => {
  await countLoads(page);
  await boot(page, GAME);
  expect(await enter(page)).toBe("hero@a");
  await page.evaluate(() => window.__visit?.("menu"));
  const fresh = "src/actors/fresh.ts";
  const renamed = "src/actors/renamed.ts";

  // `a.ts` first: saved after the page dropped it, it has no importer and Vite reloads.
  await saveAlone(A, actorFile("a:2", PLAIN));
  write({
    [fresh]: actorFile("fresh:1", PLAIN, actor("hero@fresh")),
    "src/scenes/level.ts": scene("level", "fresh", 2),
  });
  await expect.poll(() => enter(page), "new file").toBe("hero@fresh");
  await thirdFileRefused(page, fresh);

  const deletes = changes(fresh);
  renameSync(join(app?.root ?? "", fresh), join(app?.root ?? "", renamed));
  // The delete first: after the page dropped `fresh.ts`, it finds no importer and Vite reloads.
  await expect.poll(() => changes(fresh)).toBeGreaterThan(deletes);
  write({
    [renamed]: actorFile("renamed:1", PLAIN, actor("hero@renamed")),
    "src/scenes/level.ts": scene("level", "renamed", 3),
  });
  await expect.poll(() => enter(page), "renamed").toBe("hero@renamed");
  await thirdFileRefused(page, renamed);

  // `b.ts` first: a level that loads before `b.ts` has its hero fails, and nothing loads it again.
  await saveAlone(B, actorFile("b:2", BEE, actor("hero@b")));
  write({ [renamed]: actorFile("renamed:2", PLAIN, `export { Hero } from "./b";\n`) });
  await expect.poll(() => enter(page), "re-export").toBe("hero@b");
  await thirdFileRefused(page, B);
  expect(await loads(page)).toBe(1);
});

test("saved again", async ({ page }) => {
  await boot(page, GAME);
  expect(await enter(page)).toBe("hero@a");
  await page.evaluate(() => window.__visit?.("menu"));
  // `b.ts` alone first: its next save then comes past the 50 ms of the Linux watcher.
  await saveAlone(B, MOVE[B]);
  // `a.ts` alone too: saved after the page dropped it, Vite reloads.
  await saveAlone(A, MOVE[A]);
  write({ "src/scenes/level.ts": MOVE["src/scenes/level.ts"] });
  await ran(page, "level:2");
  await expect.poll(() => enter(page)).toBe("hero@b");
  await page.evaluate(() => window.__visit?.("menu"));

  write({ [B]: actorFile("b:3", PLAIN, BEE, actor("hero@b2")) });
  await ran(page, "b:3");

  await expect.poll(() => enter(page)).toBe("hero@b2");
  await thirdFileRefused(page, B);
});

test("old file unsaved", async ({ page }) => {
  for (const live of [false, true]) {
    // The shop imports the constant of `a.ts`: the file stays until it is saved.
    const shop = scene(
      "shop",
      "b",
      1,
      "Bee",
      `import { HERO_HP } from "../actors/a";\nwindow.__hp = HERO_HP;\n`,
    );
    await boot(page, { ...GAME, "src/scenes/shop.ts": shop }, { main: live ? "level" : "menu" });
    if (!live) expect(await enter(page)).toBe("hero@a");
    await page.evaluate((stay) => (stay ? undefined : window.__visit?.("menu")), live);

    const applied = swapped(page, "scene level");
    write({ [B]: MOVE[B], "src/scenes/level.ts": MOVE["src/scenes/level.ts"] });
    await applied;

    const refused = live
      ? await page
          .waitForFunction(() => window.__errors?.find((each) => each.includes("NAME_DUPLICATE")))
          .then((found) => found.jsonValue())
      : await enter(page);
    expectRefused(refused, A, B);
    expect(refused).toContain("If you are moving the actor, save the old file too.");

    write({ [A]: MOVE[A] });
    await ran(page, "a:2");

    await expect.poll(() => enter(page)).toBe("hero@b");
    await thirdFileRefused(page, B);
  }
});

/** A live level that records `version` each time it enters. */
const numbered = (version: number): string =>
  `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { Hero } from "../actors/a";
export const level = defineScene("level", () => {
  useActor(Hero);
  onEnter(() => void (globalThis.__tags ??= []).push(${version}));
});
`;
const entered = (page: Page) => page.evaluate(() => window.__tags ?? []);
const LEVEL = "src/scenes/level.ts";
const NUMBERED = { [A]: actorFile("a:1", actor("hero@a")), [LEVEL]: numbered(1) };

test("two quick saves", async ({ page }) => {
  await boot(page, NUMBERED, { main: "level" });

  // The answer for one save is held until the server handled the next save of the file.
  let hold: Promise<void> | undefined;
  let taken = false;
  await page.route(/\/scenes\/level\.ts\?/, async (route) => {
    const response = await route.fetch();
    const wait = hold;
    hold = undefined;
    if (wait !== undefined) {
      taken = true;
      await wait;
    }
    await route.fulfill({ response });
  });
  await expect.poll(() => entered(page)).toEqual([1]);

  for (const first of [2, 4, 6]) {
    let release = (): void => {};
    hold = new Promise((done) => void (release = done));
    taken = false;
    write({ [LEVEL]: numbered(first) });
    await expect.poll(() => taken, "the page asks for the save").toBe(true);
    await saveAlone(LEVEL, numbered(first + 1));
    release();

    await expect.poll(async () => (await entered(page)).length).toBe(first + 1);
    expect(await entered(page)).toEqual(Array.from({ length: first + 1 }, (_, index) => index + 1));
  }
});

test("after a failed load", async ({ page }) => {
  await countLoads(page);
  // On Linux the watcher drops a second change of a path within 50 ms: each failure has its file.
  const broken = "src/broken.ts";
  const throwing = "src/scenes/other.ts";
  const files = { ...NUMBERED, [broken]: "export {};\n", [throwing]: scene("other", "a") };
  await boot(page, files, { main: "level" });
  // A first good save: after a failed first update, Vite reloads the page.
  write({ [LEVEL]: numbered(2) });
  await expect.poll(() => entered(page)).toEqual([1, 2]);

  write({ [broken]: "const = ;\n" });
  await expect(page.locator("vite-error-overlay")).toBeAttached();
  // Each save parses all of `src`: the broken file goes before the next one.
  rmSync(join(app?.root ?? "", broken));
  const failed = page.waitForEvent("console", (m) => m.text().includes("Failed to reload"));
  write({ [throwing]: `${scene("other", "a")}throw new Error("load boom");\n` });
  await failed;
  write({ [LEVEL]: numbered(3) });

  await expect.poll(() => entered(page)).toEqual([1, 2, 3]);
  expect(await loads(page)).toBe(1);
});

/** One load, and no second one some frames later. */
async function stays(page: Page, count: number): Promise<void> {
  await expect.poll(() => loads(page)).toBe(count);
  await waitFrames(page);
  await waitFrames(page, (await frameCount(page)) + 20);
  expect(await loads(page)).toBe(count);
}

test("lean move", async ({ page }) => {
  await countLoads(page);
  await boot(page, lean(true), { main: "level", lean: true });

  await saveOldFirst(leanMove(true));
  await ran(page, "level:2");
  await pruned(page, A);
  // The save alone reloads nothing.
  await stays(page, 1);
  await page.evaluate(() => {
    void window.__late?.().then((result) => sessionStorage.setItem("test:late", result));
  });

  await stays(page, 2);
  expect(await page.evaluate(() => sessionStorage.getItem("test:late"))).toBe("ok");
  expect(await page.evaluate(() => window.__tags)).toEqual(["hero@b"]);
  expectRefused(await page.evaluate(() => window.__twin?.()), B, TWIN);
});

test("lean unused", async ({ page }) => {
  await countLoads(page);
  await boot(page, lean(false), { main: "level", lean: true });

  await saveOldFirst(leanMove(false));
  await ran(page, "level:2");
  await pruned(page, A);

  expect(await page.evaluate(() => window.__late?.())).toBe("ok");
  expect(await page.evaluate(() => window.__spawn?.())).toBe("hero@b");
  expectRefused(await page.evaluate(() => window.__twin?.()), B, TWIN);
  await stays(page, 1);
});

/** Move the hero of a level that `level` writes, from `a.ts` to `b.ts`, and wait for its new code. */
async function moveLevel(
  page: Page,
  level: (from: string, version: number) => string,
): Promise<void> {
  await boot(page, { ...GAME, "src/scenes/level.ts": level("a", 1) });
  expect(await enter(page)).toBe("hero@a");
  await page.evaluate(() => window.__visit?.("menu"));

  const applied = swapped(page, "scene level");
  await saveOldFirst({ ...MOVE, "src/scenes/level.ts": level("b", 2) });
  await applied;

  expect(await enter(page)).toBe("hero@b");
}

test("two engines", async ({ page }) => {
  const level = (from: string, version: number): string =>
    scene(
      "level",
      from,
      version,
      "Hero",
      `window.__useSecond = () => globalThis.__try(() => globalThis.__two.use(Hero.plugin));
window.__spawnSecond = () => globalThis.__two.run(() => ${tagOf("Hero._plugin.spawn()")});
`,
    );
  const third = scene(
    "other",
    "twin",
    1,
    "Hero",
    `window.__twin = () => globalThis.__try(() => globalThis.__two.use(Hero.plugin));\n`,
  );
  await boot(page, { ...GAME, "src/scenes/level.ts": level("a", 1), "src/scenes/other.ts": third });
  expect(await enter(page)).toBe("hero@a");
  await page.evaluate(async () => {
    await window.__visit?.("menu");
    await window.__second?.();
    await window.__useSecond?.(false);
  });
  expect(await page.evaluate(() => window.__spawnSecond?.())).toBe("hero@a");

  const applied = swapped(page, "scene level");
  await saveOldFirst({ ...MOVE, "src/scenes/level.ts": level("b", 2) });
  await applied;

  expect(await enter(page)).toBe("hero@b");
  expect(await page.evaluate(() => window.__useSecond?.(false))).toBe("ok");
  expect(await page.evaluate(() => window.__spawnSecond?.())).toBe("hero@b");
  expectRefused(await page.evaluate(() => window.__twin?.()), B, TWIN);
});

test("pooled actor", async ({ page }) => {
  const level = (from: string, version: number): string =>
    `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineActorPool, useActorPool } from "@gwenjs/core/actor";
import { Hero } from "../actors/${from}";
${mark(`level:${version}`)}const Pool = defineActorPool(Hero, { size: 2 });
export const level = defineScene("level", () => {
  const pool = useActorPool(Pool);
  onEnter(() => void ${record("pool.acquire()")});
});
`;
  // The scene stays on screen: a left scene that defines a pool builds no second one, at any save.
  await boot(page, { ...GAME, "src/scenes/level.ts": level("a", 1) }, { main: "level" });
  const spawned = () => page.evaluate(() => window.__tags?.at(-1));
  await expect.poll(spawned).toBe("hero@a");

  await saveOldFirst({ ...MOVE, "src/scenes/level.ts": level("b", 2) });

  await expect.poll(spawned).toBe("hero@b");
  await thirdFileRefused(page, B);
});

test("zone actor", async ({ page }) => {
  await moveLevel(
    page,
    (from, version) => `import { defineScene } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { defineZone, useZones } from "@gwenjs/core/zone";
import { Hero } from "../actors/${from}";
${mark(`level:${version}`)}const Forest = defineZone("Forest", {
  area: { x: 0, y: 0, width: 100, height: 100 },
  setup: () => {
    const handle = useActor(Hero);
    ${record("handle.spawn()")};
  },
});
export const level = defineScene("level", () => {
  useZones([Forest], { focus: () => ({ x: 50, y: 50 }), loadDistance: 20, maxLoading: 4 });
});
`,
  );
  await thirdFileRefused(page, B);
});

test("plugin actor", async ({ page }) => {
  const kit = (from: string): string => `import { definePlugin } from "@gwenjs/kit/plugin";
import { Hero } from "../actors/${from}";
export default definePlugin(() => ({
  name: "game:kit",
  async setup(engine) {
    await engine.use(Hero.plugin);
    window.__spawn = () => globalThis.__engine.run(() => ${tagOf("Hero._plugin.spawn()")});
  },
}));
`;
  await boot(page, { ...GAME, "src/plugins/kit.ts": kit("a") });
  const spawn = () => page.evaluate(() => window.__spawn?.());
  await expect.poll(spawn).toBe("hero@a");

  await saveOldFirst({ ...MOVE, "src/plugins/kit.ts": kit("b") });

  await expect.poll(spawn).toBe("hero@b");
  await thirdFileRefused(page, B);
});
