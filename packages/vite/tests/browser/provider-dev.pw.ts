/** One copy of each package the build brought into the game, in the dev server (#2036). */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  createCache,
  createGame,
  pageErrors,
  prebundled,
  requestedPaths,
  serveBuild,
  serveDev,
  storeDependency,
  type Game,
  type GameOptions,
  type GamePackage,
  type Served,
} from "./provider-dev-support";
import {
  createSelfGame,
  SELF,
  SELF_LIB,
  SELF_MODULE,
  SELF_ROW,
  type SelfGame,
} from "./provider-self-support";

declare global {
  var __providerDevCameraX: number | null | undefined;
  var __providerDevFrames: number | undefined;
  var __providerDevGameHost: unknown;
  var __providerDevLinked: number | undefined;
  var __providerDevPackageHost: unknown;
  var __providerDevSelf: number | string | undefined;
  var __providerDevState: string | undefined;
  var __providerDevVisual: string | undefined;
}

const CAMERA: GamePackage = { fixture: "camera" };
const RENDERER: GamePackage = { fixture: "renderer" };
/** A game that lists the camera provider beside its camera package. */
const CAMERA_GAME: GameOptions = { packages: [CAMERA], links: ["renderer-core", "camera-core"] };

/** The files of a plain dependency `name` of the game. */
const dependency = (name: string): Record<string, string> => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({
    name,
    type: "module",
    exports: "./index.js",
  }),
  [`node_modules/${name}/index.js`]: "export const value = 1;\n",
});

/** What the sharer imports, from a scene and from a module's path plugin. And a dead file. */
const SHARED_FILES = {
  ...dependency("fixture-provider-dev-lib"),
  ...dependency("fixture-provider-dev-lib-declared"),
  "src/modules/score.ts": [
    'import { defineGwenModule } from "@gwenjs/kit/module";',
    "export default defineGwenModule({",
    '  meta: { name: "score" },',
    '  setup: (_options, kit) => kit.addPlugin({ src: "/src/own/score.ts", export: "ScorePlugin" }),',
    "});",
  ].join("\n"),
  "src/own/score.ts": [
    'import { definePlugin } from "@gwenjs/kit/plugin";',
    'import "fixture-provider-dev-lib-declared";',
    'export const ScorePlugin = definePlugin(() => ({ name: "score", setup() {} }));',
  ].join("\n"),
  "src/scenes/shared.ts": [
    'import { defineScene } from "@gwenjs/core/scene";',
    'import { value } from "fixture-provider-dev-lib";',
    'export const shared = defineScene("shared", () => void value);',
    "",
  ].join("\n"),
  // Its import resolves nowhere: a scan that reads it fails.
  "src/tools/dead.ts": 'import "fixture-provider-dev-missing";\n',
};

const games: Game[] = [];
const servers: Served[] = [];

test.afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const game of games.splice(0)) game.remove();
});

function game(options: GameOptions): Game {
  const made = createGame(options);
  games.push(made);
  return made;
}

async function dev(root: string): Promise<Served> {
  const served = await serveDev(root);
  servers.push(served);
  return served;
}

/** The camera x the entry reads, once the engine has drawn some frames. */
async function cameraX(page: Page): Promise<number | null | undefined> {
  await expect
    .poll(() => page.evaluate(() => globalThis.__providerDevFrames ?? 0))
    .toBeGreaterThan(10);
  return page.evaluate(() => globalThis.__providerDevCameraX);
}

const cameraCoreFiles = (paths: ReadonlySet<string>): string[] =>
  [...paths].filter((path) => path.includes("camera-core"));

/** Waits for the first optimizer run to end, as when a browser opens a server already up. */
async function firstRun(root: string): Promise<void> {
  const metadata = join(root, "node_modules", ".vite", "deps", "_metadata.json");
  await expect.poll(() => existsSync(metadata)).toBe(true);
}

/** The fixture packages the optimizer has pre-bundled, sorted. */
const fixtureIds = (root: string): string[] =>
  prebundled(root)
    .filter((id) => id.startsWith("fixture-provider-dev-"))
    .sort();

const rawRendererCore = (paths: ReadonlySet<string>): string[] =>
  [...paths].filter((path) => path.includes("/renderer-core/dist/"));

/** True when the game and the package hold the same `RenderHostPlugin`. */
async function sameRenderHost(page: Page): Promise<boolean> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          globalThis.__providerDevGameHost !== undefined &&
          globalThis.__providerDevPackageHost !== undefined,
      ),
    )
    .toBe(true);
  return page.evaluate(
    () => globalThis.__providerDevGameHost === globalThis.__providerDevPackageHost,
  );
}

/** The page at `url` reads the camera of the package, from one camera-core file. */
async function expectOneCameraCore(page: Page, url: string): Promise<void> {
  const paths = requestedPaths(page);
  await page.goto(url);
  expect(await cameraX(page)).toBe(100);
  expect(cameraCoreFiles(paths)).toHaveLength(1);
}

/** A dependency a linked package and an installed one import, and no game source. */
const LIB = "fixture-provider-dev-lib";
const LINKED: GamePackage = { fixture: "linked", linked: true, built: true };
const SHARER: GamePackage = { fixture: "sharer" };
/** The config that names the linked package in `plugins`, so no module declares it. */
const LINKED_ROW =
  'import { defineConfig } from "@gwenjs/app";\nimport sharer from "fixture-provider-dev-sharer/module";\nexport default defineConfig({ mainScene: "main", modules: [sharer], plugins: [{ src: "fixture-provider-dev-linked", export: "LinkedPlugin" }] });\n';

/** What a cold load must show. */
interface ColdLoad {
  /** An id the first optimizer run holds, alone or after `>`. */
  readonly id: string;
  /** Run in the page: what its plugins wrote. */
  readonly read: () => unknown;
  readonly value: unknown;
}

const LINKED_LOAD: ColdLoad = { id: LIB, read: () => globalThis.__providerDevLinked, value: 1 };

/** The page opens after the first optimizer run: it loads once, with `id` in that run. */
async function expectOneColdLoad(
  page: Page,
  root: string,
  { id, read, value }: ColdLoad = LINKED_LOAD,
): Promise<void> {
  const served = await dev(root);
  await firstRun(root);
  expect
    .soft(prebundled(root).filter((each) => each === id || each.endsWith(`> ${id}`)))
    .not.toEqual([]);
  const errors = pageErrors(page);
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await page.goto(served.url);
  await expect.poll(() => page.evaluate(read)).toBe(value);
  // A late run of the optimizer reloads the page after the plugin first ran.
  await page.waitForTimeout(3000);

  expect.soft(errors).toEqual([]);
  expect.soft(loads).toBe(1);
  expect(
    served.terminal.filter((line) =>
      /optimized dependencies changed|Failed to resolve dependency/.test(line),
    ),
  ).toEqual([]);
}

test("a linked module and an installed one load once when cold", async ({ page }) => {
  const { root } = game({
    packages: [LINKED, SHARER],
    links: ["renderer-core"],
    files: { ...dependency(LIB), ...dependency(`${LIB}-declared`) },
  });
  await expectOneColdLoad(page, root);
});

test("a linked config row and an installed module load once when cold", async ({ page }) => {
  const { root } = game({
    packages: [LINKED, SHARER],
    links: ["renderer-core"],
    files: {
      ...dependency(LIB),
      ...dependency(`${LIB}-declared`),
      "gwen.config.ts": LINKED_ROW,
    },
  });
  await expectOneColdLoad(page, root);
});

test("a dependency the game root cannot resolve loads once when cold", async ({ page }) => {
  for (const files of [{}, { "gwen.config.ts": LINKED_ROW }]) {
    const { root } = game({
      packages: [LINKED, SHARER],
      links: ["renderer-core"],
      files: { ...dependency(`${LIB}-declared`), ...files },
    });
    storeDependency(root, LIB, ["fixture-provider-dev-linked", "fixture-provider-dev-sharer"]);
    expect(existsSync(join(root, "node_modules", LIB))).toBe(false);
    const own = await page.context().newPage();
    await expectOneColdLoad(own, root);
    await own.close();
  }
});

const SELF_LOAD: ColdLoad = { id: SELF_LIB, read: () => globalThis.__providerDevSelf, value: 1 };

/** A game in the repository of its package, which no `node_modules` links. */
function selfGame(config: string, stored = false): SelfGame {
  const made = createSelfGame(config, stored);
  games.push(made);
  expect(existsSync(join(made.repo, "node_modules", SELF))).toBe(false);
  expect(existsSync(join(made.root, "node_modules"))).toBe(false);
  return made;
}

test("a game in the repository of its package loads once when cold", async ({ page }) => {
  const { root } = selfGame(SELF_MODULE);
  const refused: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) refused.push(`${response.status()} ${response.url()}`);
  });
  await expectOneColdLoad(page, root, SELF_LOAD);
  expect(refused).toEqual([]);
});

test("a config row of the own package loads once and reads its option", async ({ page }) => {
  const { root } = selfGame(SELF_ROW);
  await expectOneColdLoad(page, root, { ...SELF_LOAD, value: "from the row" });
});

test("an own package loads once with a dependency the game root cannot resolve", async ({
  page,
}) => {
  const { root, repo } = selfGame(SELF_MODULE, true);
  expect(existsSync(join(repo, "node_modules", SELF_LIB))).toBe(false);
  await expectOneColdLoad(page, root, SELF_LOAD);
});

test("an edit of the own package reaches the page as for a linked package", async ({ page }) => {
  /** The page loads from the first one to the value `file` gets while the server runs. */
  const loadsOfEdit = async (root: string, file: string, read: ColdLoad["read"]) => {
    const served = await serveDev(root, undefined, true);
    servers.push(served);
    await firstRun(root);
    const tab = await page.context().newPage();
    let loads = 0;
    tab.on("load", () => {
      loads += 1;
    });
    await tab.goto(served.url);
    await expect.poll(() => tab.evaluate(read)).toBe(1);
    // A late run of the optimizer reloads the page after the plugin first ran.
    await tab.waitForTimeout(2000);
    writeFileSync(file, "export const read = () => 2;\n");
    await expect.poll(() => tab.evaluate(read)).toBe(2);
    await tab.waitForTimeout(500);
    await tab.close();
    return loads;
  };

  const own = selfGame(SELF_MODULE);
  const ownLoads = await loadsOfEdit(own.root, join(own.repo, "dist", "read.js"), SELF_LOAD.read);
  const { root } = game({ packages: [LINKED], links: ["renderer-core"], files: dependency(LIB) });
  const file = join(root, "linked", "fixture-provider-dev-linked", "dist", "read.js");
  expect(ownLoads).toBe(await loadsOfEdit(root, file, LINKED_LOAD.read));
});

test("an installed contract provider and its consumer load once when cold", async ({ page }) => {
  // Four cold starts, each with a wait for a late run of the optimizer.
  test.slow();
  const load: ColdLoad = {
    id: "fixture-provider-dev-visual/visual",
    read: () => globalThis.__providerDevVisual,
    value: "visual",
  };
  for (let start = 0; start < 4; start += 1) {
    const { root } = game({
      packages: [{ fixture: "visual" }, { fixture: "reader" }],
      links: ["renderer-core"],
    });
    const own = await page.context().newPage();
    await expectOneColdLoad(own, root, load);
    await own.close();
  }
});

test("a package and the entry share one copy of camera-core", async ({ page }) => {
  const { root } = game(CAMERA_GAME);
  await expectOneCameraCore(page, (await dev(root)).url);
});

test("a package and the entry share one copy of renderer-core", async ({ page }) => {
  const { root } = game({ packages: [RENDERER], links: ["renderer-core"] });
  const served = await dev(root);
  const paths = requestedPaths(page);
  await page.goto(served.url);

  expect(await sameRenderHost(page)).toBe(true);
  expect(rawRendererCore(paths)).toEqual([]);
});

test("a package a module declares is one copy, installed and linked", async ({ page }) => {
  for (const linked of [false, true]) {
    const { root } = game({
      packages: [{ fixture: "state", linked }, { fixture: "writer" }],
      links: ["renderer-core"],
    });
    const served = await dev(root);
    await page.goto(served.url);
    await expect
      .poll(() => page.evaluate(() => globalThis.__providerDevState), {
        message: linked ? "linked" : "installed",
      })
      .toBe("writer");
  }
});

test("a linked package is one copy with a cache outside the game", async ({ page }) => {
  // The linked package is declared by its own module, then by a row of the config.
  const row =
    'import { defineConfig } from "@gwenjs/app";\nimport writer from "fixture-provider-dev-writer/module";\nexport default defineConfig({ mainScene: "main", modules: [writer], plugins: [{ src: "fixture-provider-dev-state", export: "StatePlugin" }] });\n';
  for (const files of [{}, { "gwen.config.ts": row }]) {
    const { root } = game({
      packages: [{ fixture: "state", linked: true }, { fixture: "writer" }],
      links: ["renderer-core"],
      files,
    });
    const cache = createCache();
    games.push(cache);
    const served = await serveDev(root, cache.root);
    servers.push(served);
    await page.goto(served.url);

    await expect.poll(() => page.evaluate(() => globalThis.__providerDevState)).toBe("writer");
  }
});

test("a cold start with installed packages loads once, with no error", async ({ page }) => {
  const { root } = game({
    packages: [{ fixture: "state" }, { fixture: "writer" }, { fixture: "sharer" }],
    links: ["renderer-core"],
    files: SHARED_FILES,
  });
  const served = await dev(root);
  await firstRun(root);
  // A package the first run misses starts a second one. Whether the page then fails depends on when
  // that run ends, so the list of the first run is read too.
  expect
    .soft(fixtureIds(root))
    .toEqual([
      "fixture-provider-dev-lib",
      "fixture-provider-dev-lib-declared",
      "fixture-provider-dev-sharer",
      "fixture-provider-dev-state",
      "fixture-provider-dev-writer",
    ]);
  // A chunk keeps `#gwen/<x>`, so the first run must name the module behind it.
  expect
    .soft(prebundled(root))
    .toEqual(expect.arrayContaining(["@gwenjs/core/bridge", "@gwenjs/core/tween"]));
  const errors = pageErrors(page);
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await page.goto(served.url);

  await expect.poll(() => page.evaluate(() => globalThis.__providerDevState)).toBe("writer");
  expect(errors).toEqual([]);
  expect(loads).toBe(1);
  expect(served.terminal.filter((line) => line.includes("dependency scan"))).toEqual([]);
});

test("the first run holds what each game source and page imports", async () => {
  const { root } = game({
    packages: [],
    links: ["renderer-core"],
    files: {
      ...dependency("fixture-provider-dev-lib-config"),
      ...dependency("fixture-provider-dev-lib-folder"),
      ...dependency("fixture-provider-dev-lib-log"),
      ...dependency("fixture-provider-dev-lib-mjs"),
      ...dependency("fixture-provider-dev-lib-page"),
      ...dependency("fixture-provider-dev-lib-path"),
      ...dependency("fixture-provider-dev-lib-plugin"),
      ...dependency("fixture-provider-dev-lib-provider"),
      ...dependency("fixture-provider-dev-lib-row"),
      "gwen.config.ts": [
        'import { defineConfig } from "@gwenjs/app";',
        "export default defineConfig({",
        '  mainScene: "main",',
        "  plugins: [",
        '    { src: "./src/own/bare", export: "BarePlugin" },',
        '    { src: "/src/own/rooted.ts", export: "RootedPlugin" },',
        '    { src: "./src/own/folder", export: "FolderPlugin" },',
        '    { src: "/src/own/script", export: "ScriptPlugin" },',
        '    { src: "fixture-provider-dev-lib-row", export: "value" },',
        '    { src: "@gwenjs/camera-core", export: "CameraPlugin" },',
        "  ],",
        '  logger: { providers: [{ src: "/src/own/log.ts", export: "logProvider" },',
        '    { src: "fixture-provider-dev-lib-provider", export: "value" }] },',
        "});",
        "",
      ].join("\n"),
      "src/own/folder/index.ts": 'import "fixture-provider-dev-lib-folder";\n',
      "src/own/script.mjs": 'import "fixture-provider-dev-lib-mjs";\n',
      "src/own/bare.ts": 'import "fixture-provider-dev-lib-path";\n',
      "src/own/rooted.ts": 'import "fixture-provider-dev-lib-config";\n',
      "src/own/log.ts": 'import "fixture-provider-dev-lib-log";\n',
      "src/plugins/local.ts": 'import "fixture-provider-dev-lib-plugin";\n',
      "page.html": '<script type="module" src="/src/page.ts"></script>\n',
      "src/page.ts": 'import "fixture-provider-dev-lib-page";\n',
    },
  });
  await dev(root);
  await firstRun(root);

  expect(fixtureIds(root)).toEqual([
    "fixture-provider-dev-lib-config",
    "fixture-provider-dev-lib-folder",
    "fixture-provider-dev-lib-log",
    "fixture-provider-dev-lib-mjs",
    "fixture-provider-dev-lib-page",
    "fixture-provider-dev-lib-path",
    "fixture-provider-dev-lib-plugin",
    "fixture-provider-dev-lib-provider",
    "fixture-provider-dev-lib-row",
  ]);
  expect(prebundled(root)).toContain("@gwenjs/app > @gwenjs/camera-core");
});

test("a camera at x = 100 moves the actor as in the built game", async ({ page }) => {
  const { root } = game(CAMERA_GAME);
  const drawnAt = async (url: string): Promise<number | undefined> => {
    await page.goto(url);
    await cameraX(page);
    return (await page.locator("[data-origin]").boundingBox())?.x;
  };
  const centre = (page.viewportSize()?.width ?? 0) / 2;

  const built = await serveBuild(root);
  servers.push(built);
  const inBuild = await drawnAt(built.url);
  expect(inBuild).toBe(centre - 100);

  expect(await drawnAt((await dev(root)).url)).toBe(inBuild);
});

test("one copy on a cold start and on a warm start", async ({ page, context }) => {
  const { root } = game(CAMERA_GAME);
  const metadata = join(root, "node_modules", ".vite", "deps", "_metadata.json");
  expect(existsSync(metadata)).toBe(false);
  const cold = await dev(root);
  await expectOneCameraCore(page, cold.url);
  await page.close();
  await cold.close();

  expect(existsSync(metadata)).toBe(true);
  const warm = await dev(root);
  await expectOneCameraCore(await context.newPage(), warm.url);
});

test("one copy when the game does not list the provider", async ({ page }) => {
  const { root } = game({
    packages: [{ fixture: "camera", nested: ["camera-core"] }],
    links: ["renderer-core"],
  });
  expect(existsSync(join(root, "node_modules", "@gwenjs", "camera-core"))).toBe(false);
  await expectOneCameraCore(page, (await dev(root)).url);
});

test("a game with no camera loads no camera-core", async ({ page }) => {
  const { root } = game({ packages: [RENDERER], links: ["renderer-core"] });
  const served = await dev(root);
  await firstRun(root);
  const paths = requestedPaths(page);
  const errors = pageErrors(page);
  await page.goto(served.url);

  expect(await sameRenderHost(page)).toBe(true);
  expect(rawRendererCore(paths)).toEqual([]);
  expect(cameraCoreFiles(paths)).toEqual([]);
  const ids = prebundled(root);
  expect(ids.filter((id) => id.includes("camera-core"))).toEqual([]);
  expect(ids.filter((id) => id.startsWith("@gwenjs/app > @gwenjs/core"))).toEqual([]);
  expect(served.terminal.filter((line) => /failed to resolve|error/i.test(line))).toEqual([]);
  expect(errors).toEqual([]);
});
