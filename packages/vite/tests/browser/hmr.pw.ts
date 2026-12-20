import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as listenOn } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
    /** The entity no scene owns, made by the fixture probe (`src/plugins/probe.ts`). */
    __outside?: {
      make(value: number): string;
      read(): { id: string; value: number | undefined } | undefined;
    };
  }
}

const WASM = fileURLToPath(
  new URL("../../../core/wasm/light-dev/gwen_core_bg.wasm", import.meta.url),
);

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function boot(page: Page, opened: App): Promise<string[]> {
  await countLoads(page);
  const lines = consoleLines(page);
  await page.goto(opened.url);
  await waitFrames(page);
  expect(await loads(page)).toBe(1);
  return lines;
}

function requireNumber(value: number | undefined, label: string): number {
  if (typeof value !== "number") throw new Error(`${label} is absent`);
  return value;
}

function requireString(value: string | undefined, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${label} is absent`);
  return value;
}

/** The file named in a `[GWEN HMR] full reload — … (file)` line. Never the absolute prefix. */
function reloadFile(line: string): string {
  const matched = /full reload — [^\n]* \(([^)]+)\)/.exec(line);
  return matched?.[1] ?? "";
}

/** Score and probe numbers read in one turn of the page, so they belong to the same frame. */
async function sample(page: Page) {
  const read = await page.evaluate(() => ({
    score: globalThis.__score0,
    ...window.__hmrProbe?.snapshot(),
  }));
  return {
    score: requireNumber(read.score, "score"),
    frame: requireNumber(read.frameCount, "frame"),
    entities: requireNumber(read.entityCount, "entities"),
  };
}

type Sample = Awaited<ReturnType<typeof sample>>;

async function remember(page: Page): Promise<Sample> {
  await page.evaluate(() => {
    window.__mark = "alive";
  });
  // Many frames first: a swap that resets the counter to 0 must land below this value.
  await waitFrames(page, 120);
  return sample(page);
}

/** One load, the mark, the scene, and a score that gained about one per frame since `before`. */
async function stillThere(page: Page, before: Sample): Promise<Sample> {
  await waitFrames(page, (await frameCount(page)) + 20);
  expect.soft(await loads(page)).toBe(1);
  expect.soft(await page.evaluate(() => window.__mark)).toBe("alive");
  expect.soft(await page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("menu");
  const after = await sample(page);
  // Above the pre-swap value (a reset to 0 fails).
  expect.soft(after.score).toBeGreaterThan(before.score);
  // One per frame, whatever the poll lag: measured 0 missed over 10 swaps, 1 allowed for frame order.
  expect.soft(after.frame - before.frame - (after.score - before.score)).toBeLessThanOrEqual(1);
  return after;
}

/** Exactly one reload, the reason printed `times` times (once, after the reload), and the stored key cleared. */
async function oneReload(page: Page, lines: string[], code: string, times = 1): Promise<void> {
  await expect.poll(() => loads(page)).toBe(2);
  await waitFrames(page);
  const frames = await frameCount(page);
  await waitFrames(page, frames + 20);
  expect(await loads(page)).toBe(2);
  expect(lines.filter((line) => line.includes(code)).length).toBe(times);
  expect(await page.evaluate(() => sessionStorage.getItem("gwen:hmr-reload"))).toBeNull();
}

async function markerIds(page: Page): Promise<{ scene: string; layout: string }> {
  const ids = await page.evaluate(() => ({ ...globalThis.__markerByTag }));
  return {
    scene: requireString(ids.scene, "scene marker"),
    layout: requireString(ids.layout, "layout marker"),
  };
}

function portIsFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const probe = listenOn();
    probe.once("error", () => done(false));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => done(true));
    });
  });
}

test("editing a system keeps entity ids, runtime component values and the active scene without a page load", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  await page.evaluate(() => {
    window.__mark = "alive";
  });
  // Many frames first: a swap that resets the counter to 0 must land below this value.
  await waitFrames(page, 120);
  const markerId = await page.evaluate(() => globalThis.__markerId);
  const scoreBefore = requireNumber(await page.evaluate(() => globalThis.__score0), "score");
  if (typeof markerId !== "string") throw new Error("marker id is absent");
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v2");
  // The swapped system must tick again: wait for engine frames after the swap, not for time.
  const frameAtSwap = await page.evaluate(() => window.__hmrProbe?.snapshot().frameCount ?? 0);
  const scoreAtSwap = requireNumber(await page.evaluate(() => globalThis.__score0), "score");
  await waitFrames(page, frameAtSwap + 20);
  // Soft: one failing check does not hide the others (a reload resets the counter and `__mark`).
  expect.soft(await loads(page)).toBe(1);
  expect.soft(await page.evaluate(() => window.__mark)).toBe("alive");
  expect.soft(await page.evaluate(() => globalThis.__markerId)).toBe(markerId);
  const scoreAfter = requireNumber(await page.evaluate(() => globalThis.__score0), "score");
  // Above the pre-swap value (a reset to 0 fails) and still growing (a frozen system fails).
  expect.soft(scoreAfter).toBeGreaterThan(scoreBefore);
  expect.soft(scoreAfter).toBeGreaterThan(scoreAtSwap);
  expect.soft(await page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("menu");
  expect(lines.some((line) => line.includes("applied system CounterSystem"))).toBe(true);
  await expect
    .poll(
      () => app?.terminal.some((line) => line.includes("applied system CounterSystem")) ?? false,
    )
    .toBe(true);
});

test("the engine context set through @gwenjs/core/bootstrap is the one the root entry and an actor factory read", async ({
  page,
}) => {
  app = await openApp();
  await boot(page, app);
  const start = await remember(page);
  // The scene's await restored the engine through the bootstrap entry: `useEngine()` (root
  // entry) still returns the engine the Marker factory saw. Two module copies would throw.
  expect(await page.evaluate(() => globalThis.__engineIdentity)).toBe(true);
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v2");
  expect(await page.evaluate(() => globalThis.__engineIdentity)).toBe(true);
  await stillThere(page, start);
  expect(await loads(page)).toBe(1);
});

test("the applied line lists closure state as reset", async ({ page }) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect
    .poll(() => lines.find((line) => line.startsWith("[GWEN HMR] applied system CounterSystem")))
    .toBeTruthy();
  const line = lines.find((item) => item.startsWith("[GWEN HMR] applied system CounterSystem"));
  expect(line?.endsWith("reset: closure state")).toBe(true);
  expect(await loads(page)).toBe(1);
});

test("the terminal applied line is the browser applied line", async ({ page }) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  const applied = (items: readonly string[]) =>
    items.find((item) => item.startsWith("[GWEN HMR] applied system CounterSystem"));
  await expect.poll(() => applied(lines)).toBeTruthy();
  await expect.poll(() => applied(app?.terminal ?? [])).toBeTruthy();
  expect(applied(app.terminal)).toBe(applied(lines));
  expect(applied(app.terminal)?.endsWith("reset: closure state")).toBe(true);
});

test("one swap leaves one identical GWEN HMR line in the console and the terminal", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v2");
  const ours = (items: readonly string[]) => items.filter((item) => item.includes("[GWEN HMR]"));
  await expect.poll(() => ours(lines).length).toBe(1);
  await expect.poll(() => ours(app?.terminal ?? []).length).toBe(1);
  // A second line landing later would show after these frames, not in the poll.
  await waitFrames(page, (await frameCount(page)) + 20);
  expect(ours(lines)).toHaveLength(1);
  expect(ours(app.terminal)).toEqual(ours(lines));
  expect(await loads(page)).toBe(1);
});

test("editing an actor respawns only its instances with their props and keeps their ids", async ({
  page,
}) => {
  app = await openApp();
  await boot(page, app);
  const start = await remember(page);
  const before = await markerIds(page);
  const extraId = requireString(await page.evaluate(() => globalThis.__extraId), "extra id");
  const extraRuns = requireNumber(await page.evaluate(() => globalThis.__extraRuns), "extra runs");
  expect(before.scene).not.toBe(before.layout);
  app.edit("src/actors/Marker.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__actorVersion)).toBe("v2");
  const after = await markerIds(page);
  const tags = await page.evaluate(() => ({ ...globalThis.__markerTagById }));
  expect(after.scene).toBe(before.scene);
  expect(after.layout).toBe(before.layout);
  expect(tags[before.scene]).toBe("scene");
  expect(tags[before.layout]).toBe("layout");
  expect(await page.evaluate(() => globalThis.__extraId)).toBe(extraId);
  expect(await page.evaluate(() => globalThis.__extraRuns)).toBe(extraRuns);
  // Two at boot (scene and layout) plus one respawn each: one skipped instance fails.
  expect(await page.evaluate(() => globalThis.__markerRuns)).toBe(4);
  await stillThere(page, start);
});

test("editing the active scene keeps it active and the next transition uses the new onEnter", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  await remember(page);
  const marker = (await markerIds(page)).scene;
  app.edit("src/scenes/menu.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => lines.some((line) => line.includes("applied scene menu (1)"))).toBe(true);
  // The scene runtime leaves the active scene and builds it again from the new code: it stays the
  // active scene, enters again with the new onEnter, and its entities are new ones.
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEnter)).toBe("v2");
  expect((await markerIds(page)).scene).not.toBe(marker);
  expect(await loads(page)).toBe(1);
  expect(await page.evaluate(() => window.__mark)).toBe("alive");
  expect(await page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("menu");
  await waitFrames(page, (await frameCount(page)) + 20);
  app.edit("src/scenes/level.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => lines.some((line) => line.includes("applied scene level"))).toBe(true);
  await page.evaluate(() => {
    window.__go?.();
  });
  await expect.poll(() => page.evaluate(() => globalThis.__levelEnter)).toBe("v2");
  expect(await page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("level");
  expect(await loads(page)).toBe(1);
});

test("a scene save keeps an entity outside the scene, its runtime value and the active scene", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  await remember(page);
  const outsideId = await page.evaluate(() => window.__outside?.make(42));
  expect(typeof outsideId).toBe("string");
  const marker = (await markerIds(page)).scene;
  app.edit("src/scenes/menu.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => lines.some((line) => line.includes("applied scene menu (1)"))).toBe(true);
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEnter)).toBe("v2");
  // The scene's own entities are new ones, the entity outside it is the same one.
  expect((await markerIds(page)).scene).not.toBe(marker);
  expect(await page.evaluate(() => window.__outside?.read())).toEqual({ id: outsideId, value: 42 });
  expect(await page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("menu");
  expect(await loads(page)).toBe(1);
  expect(await page.evaluate(() => window.__mark)).toBe("alive");
});

test("editing a layout replaces only that layout's entities", async ({ page }) => {
  app = await openApp();
  await boot(page, app);
  const start = await remember(page);
  const before = await markerIds(page);
  expect(before.scene).not.toBe(before.layout);
  app.edit("src/layouts/Hud.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__layoutVersion)).toBe("v2");
  const after = await markerIds(page);
  expect(after.layout).not.toBe(before.layout);
  expect(after.scene).toBe(before.scene);
  // The old layout entity is gone: the world holds as many entities as before.
  expect((await stillThere(page, start)).entities).toBe(start.entities);
});

test("editing a local plugin tears it down before setup and keeps the world", async ({ page }) => {
  app = await openApp();
  await boot(page, app);
  const start = await remember(page);
  const expected = ["setup:v1", "teardown:v1", "setup:v2"];
  const log = (): Promise<string[]> => page.evaluate(() => globalThis.__pluginLog ?? []);
  app.edit("src/plugins/probe.ts", (text) =>
    text.replace('log.push("setup:v1")', 'log.push("setup:v2")'),
  );
  await expect.poll(log).toEqual(expected);
  await stillThere(page, start);
  // A second swap landing later would show here, not in the poll.
  expect(await log()).toEqual(expected);
});

test("editing a source-linked package plugin swaps it in place", async ({ page }) => {
  app = await openApp({ modules: ["@gwenjs/fixture-app-hmr-linked-plugin"] });
  await boot(page, app);
  expect(await page.evaluate(() => globalThis.__linkedVersion)).toBe("v1");
  const start = await remember(page);
  app.edit("linked-plugin/index.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__linkedVersion)).toBe("v2");
  await stillThere(page, start);
});

test("a component layout change reloads and shows VITE:HMR_COMPONENT_LAYOUT_CHANGED", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/components/Score.ts", (text) =>
    text.replace("{ value: Types.f32 }", "{ value: Types.f32, extra: Types.f32 }"),
  );
  await oneReload(page, lines, "VITE:HMR_COMPONENT_LAYOUT_CHANGED");
});

test("a component layout reload leaves one GWEN HMR line in the console and the terminal", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/components/Score.ts", (text) =>
    text.replace("{ value: Types.f32 }", "{ value: Types.f32, extra: Types.f32 }"),
  );
  await oneReload(page, lines, "VITE:HMR_COMPONENT_LAYOUT_CHANGED");
  const ours = (items: readonly string[]) => items.filter((item) => item.includes("[GWEN HMR]"));
  expect(ours(lines)).toHaveLength(1);
  await expect.poll(() => ours(app?.terminal ?? []).length).toBe(1);
  expect(ours(app.terminal).join("\n")).toContain("VITE:HMR_COMPONENT_LAYOUT_CHANGED");
});

test("an edit no module accepts prints one terminal line with VITE:HMR_NO_BOUNDARY, the file and the reason", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/cfg/limits.ts", (text) => text.replace("1000", "1500"));
  await oneReload(page, lines, "VITE:HMR_NO_BOUNDARY");
  const hits = (items: readonly string[]) =>
    items.filter((item) => item.includes("VITE:HMR_NO_BOUNDARY"));
  await expect.poll(() => hits(app?.terminal ?? []).length).toBe(1);
  const line = hits(app.terminal)[0] ?? "";
  // `[GWEN HMR] full reload — <reason> (<file>) (<code>)`: the file is the first group in parentheses.
  expect(line).toMatch(
    /^\[GWEN HMR\] full reload — no module accepted this update \([^)]*src\/cfg\/limits\.ts\) \(VITE:HMR_NO_BOUNDARY\)$/,
  );
});

test("an edit no module accepts reloads and shows VITE:HMR_NO_BOUNDARY", async ({ page }) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/cfg/limits.ts", (text) => text.replace("1000", "1500"));
  // recordNoBoundary stores the reason and does not warn. showStoredReload prints it once, after the reload.
  await oneReload(page, lines, "VITE:HMR_NO_BOUNDARY");
  const hits = lines.filter((line) => line.includes("VITE:HMR_NO_BOUNDARY"));
  expect(reloadFile(hits[0] ?? "").endsWith("src/cfg/limits.ts")).toBe(true);
});

test("adding a file under src/plugins reloads once and shows VITE:HMR_FILE_LIST_CHANGED", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  writeFileSync(
    join(app.root, "src/plugins/second.ts"),
    'import { definePlugin } from "@gwenjs/kit/plugin";\nexport default definePlugin(() => ({ name: "hmr:second", setup() {} }));\n',
  );
  await oneReload(page, lines, "VITE:HMR_FILE_LIST_CHANGED");
  expect(app.sent).not.toContain("full-reload");
});

test("adding a scene reloads once and shows VITE:HMR_SCENE_SET_CHANGED", async ({ page }) => {
  app = await openApp();
  const lines = await boot(page, app);
  writeFileSync(
    join(app.root, "src/scenes/extra.ts"),
    'import { defineScene } from "@gwenjs/core/scene";\nexport const extra = defineScene("extra", () => {});\n',
  );
  await oneReload(page, lines, "VITE:HMR_SCENE_SET_CHANGED");
});

test("editing gwen.config.ts restarts the server, reloads the page once and shows VITE:HMR_CONFIG_CHANGED with the new config", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("gwen.config.ts", (text) => text.replace('mainScene: "menu"', 'mainScene: "level"'));
  await oneReload(page, lines, "VITE:HMR_CONFIG_CHANGED");
  expect(await page.evaluate(() => window.__hmrProbe?.snapshot().scene)).toBe("level");
  expect(app.sent).not.toContain("full-reload");
  // A system lives while its scene is active: enter the menu, which owns the counter.
  await page.evaluate(() => {
    window.__goMenu?.();
  });
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v1");
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v2");
  expect(await loads(page)).toBe(2);
  expect(lines.some((line) => line.includes("VITE:TRANSFORM_UNSUPPORTED"))).toBe(false);
  const root = app.root;
  const port = Number(new URL(app.url).port);
  await app.close();
  app = undefined;
  expect(existsSync(root)).toBe(false);
  expect(await portIsFree(port)).toBe(true);
});

test("editing a src/modules file that the page also imports reloads the page once and shows VITE:HMR_MODULE_CHANGED", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  app.edit("src/modules/shared.ts", (text) => text.replace('"v1"', '"v2"'));
  await oneReload(page, lines, "VITE:HMR_MODULE_CHANGED");
  expect(await page.evaluate(() => globalThis.__shared)).toBe("v2");
});

test("a rebuilt WASM core reloads once and shows VITE:HMR_WASM_REBUILT, not VITE:HMR_NO_BOUNDARY", async ({
  page,
}) => {
  app = await openApp();
  const lines = await boot(page, app);
  writeFileSync(WASM, readFileSync(WASM));
  await oneReload(page, lines, "VITE:HMR_WASM_REBUILT");
  expect(lines.some((line) => line.includes("VITE:HMR_NO_BOUNDARY"))).toBe(false);
  const reasonAt = app.sent.indexOf("custom:gwen:hmr-reload");
  const fullAt = app.sent.indexOf("full-reload");
  expect(reasonAt).toBeGreaterThanOrEqual(0);
  expect(fullAt).toBeGreaterThan(reasonAt);
});

test("an edit of a pre-bundled package plugin changes nothing and says nothing", async ({
  page,
}) => {
  app = await openApp({ modules: ["fixture-prebundled-plugin"], prebundled: true });
  const lines = await boot(page, app);
  expect(await page.evaluate(() => globalThis.__prebundledVersion)).toBe("v1");
  const start = await remember(page);
  app.edit("node_modules/fixture-prebundled-plugin/index.js", (text) =>
    text.replace('"v1"', '"v2"'),
  );
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v2");
  await stillThere(page, start);
  expect(await page.evaluate(() => globalThis.__prebundledVersion)).toBe("v1");
  expect(lines.some((line) => line.includes("hmr:prebundled"))).toBe(false);
});

test("physics2d: a system edit is applied in place", async ({ page }) => {
  app = await openApp({ modules: ["@gwenjs/physics2d"] });
  const lines = await boot(page, app);
  expect(lines.some((line) => line.includes("physics2d variant active"))).toBe(true);
  const start = await remember(page);
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v2");
  await stillThere(page, start);
});

test("physics3d: a system edit is applied in place", async ({ page }) => {
  app = await openApp({ modules: ["@gwenjs/physics3d"] });
  const lines = await boot(page, app);
  expect(lines.some((line) => line.includes("physics3d variant active"))).toBe(true);
  const start = await remember(page);
  app.edit("src/systems/Counter.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => page.evaluate(() => globalThis.__systemVersion)).toBe("v2");
  await stillThere(page, start);
});
