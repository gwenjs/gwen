/** A relative `src` of a plugin starts from the root of the game (#2125). */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  createCache,
  createGame,
  serveBuild,
  serveDev,
  type Game,
  type Served,
} from "./provider-dev-support";

declare global {
  /** What the plugins of the game wrote, in order. */
  var __pluginSrc: string[] | undefined;
}

const CODE = "VITE:PLUGIN_FILE_NOT_FOUND";
const HINT = [
  "read from the root of the game",
  'writes the name of its package, such as "my-kit/plugin"',
];
const ENTRY = "/@gwenjs/gwen-entry";

const games: Game[] = [];
const servers: Served[] = [];

test.afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const game of games.splice(0)) game.remove();
});

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

/** A game with `files`, and `gwen.config.ts` holding `keys` beside its main scene. */
function game(files: Readonly<Record<string, string>>, keys?: string): string {
  const config =
    keys === undefined
      ? {}
      : { "gwen.config.ts": `export default { mainScene: "main", ${keys} };\n` };
  const made = createGame({
    packages: [],
    links: ["renderer-core"],
    files: { ...config, ...files },
  });
  games.push(made);
  return made.root;
}

/** The `plugins` key of the config, one row per `[src, export]`. */
const plugins = (...rows: readonly (readonly [string, string])[]): string =>
  `plugins: ${JSON.stringify(rows.map(([src, name]) => ({ src, export: name })))}`;

/** A plugin file: its export `name` writes its `label` option, or `wrote`, when it is set up. */
const plugin = (name: string, wrote: string): string =>
  `export const ${name} = (options) => ({
  name: "${name}",
  setup() {
    (globalThis.__pluginSrc ??= []).push(options?.label ?? "${wrote}");
  },
});
`;

/** A local module of the game that adds one plugin. */
const localModule = (src: string, name: string): string =>
  `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({
  meta: { name: "local" },
  setup: (_options, kit) => kit.addPlugin({ src: "${src}", export: "${name}" }),
});
`;

/** What the page wrote. A reload destroys the context mid-read: the caller polls again. */
async function wrote(page: Page): Promise<readonly string[]> {
  try {
    return await page.evaluate(() => globalThis.__pluginSrc ?? []);
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes("Execution context was destroyed")) {
      return [];
    }
    throw error;
  }
}

async function dev(root: string, watching = false): Promise<Served> {
  const served = await serveDev(root, undefined, watching);
  servers.push(served);
  return served;
}

/** Builds and serves `root`. `failure` is the message of a failed build, else `""`. */
async function built(
  root: string,
  pages: readonly string[] = [],
): Promise<{ failure: string; url: string }> {
  try {
    const served = await serveBuild(root, pages);
    servers.push(served);
    return { failure: "", url: served.url };
  } catch (error: unknown) {
    return { failure: error instanceof Error ? error.message : String(error), url: "" };
  }
}

/** The built game, then the one of the dev server, write `expected`. */
async function expectStarts(page: Page, root: string, expected: readonly string[]): Promise<void> {
  const build = await built(root);
  expect(build.failure).toBe("");
  for (const url of [build.url, (await dev(root)).url]) {
    await page.goto(url);
    await expect.poll(() => wrote(page), { message: url }).toEqual(expected);
  }
}

const occurrences = (text: string, part: string): number => text.split(part).length - 1;

/** The build and the dev server of `root` give one error for `src`, with the file it tried. */
async function expectOneError(
  page: Page,
  root: string,
  { src, name, file, pages }: { src: string; name: string; file: string; pages?: string[] },
): Promise<void> {
  const told = [CODE, `"${src}"`, `export "${name}"`, join(root, file), ...HINT];

  const { failure } = await built(root, pages);
  expect(failure).toContain("Build failed with 1 error");
  for (const part of told) expect(failure).toContain(part);
  expect(occurrences(failure, CODE)).toBe(1);
  expect(failure).not.toContain(ENTRY);
  expect(failure).not.toContain("VITE:FEATURE_SCAN_TIMEOUT");

  const served = await dev(root);
  await page.goto(served.url);
  const message = page.locator("vite-error-overlay .message-body");
  for (const part of told) await expect(message).toContainText(part);
  await expect(message).not.toContainText(ENTRY);
  expect(occurrences(await message.innerText(), CODE)).toBe(1);
  const errors = served.terminal.filter((line) => /error|failed/i.test(line));
  expect(errors.filter((line) => !line.includes(CODE))).toEqual([]);
  expect(errors.filter((line) => line.includes("Failed to resolve import"))).toEqual([]);
}

test("a built and served game leaves NODE_ENV as it was", async () => {
  const mode = process.env["NODE_ENV"];
  delete process.env["NODE_ENV"];
  try {
    expect((await built(game({}))).failure).toBe("");
    // A value left here turns every later dev server of the run into a production one.
    expect(process.env["NODE_ENV"]).toBeUndefined();
  } finally {
    if (mode === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = mode;
  }
});

test("a module relative src starts", async ({ page }) => {
  // A folder of `src/plugins` is not scanned: only the module installs this one.
  const root = game({
    "src/modules/local.ts": localModule("./src/plugins/score", "ScorePlugin"),
    "src/plugins/score/index.ts": plugin("ScorePlugin", "score"),
  });
  await expectStarts(page, root, ["score"]);
});

test("a config relative src gets options", async ({ page }) => {
  const row = `{ src: "./src/own/hud", export: "HudPlugin", options: { label: "lives" } }`;
  const root = game({ "src/own/hud.ts": plugin("HudPlugin", "no options") }, `plugins: [${row}]`);
  await expectStarts(page, root, ["lives"]);
});

test("a relative log provider logs", async ({ page }) => {
  const root = game(
    {
      "src/own/log.ts": `export const logProvider = () => ({
  handle(entry) {
    if (entry.message === "hello") (globalThis.__pluginSrc ??= []).push("logged hello");
  },
});
`,
      "src/own/talker.ts": `export const TalkerPlugin = () => ({
  name: "talker",
  setup(engine) {
    engine.inject("logger").warn("hello");
  },
});
`,
    },
    `logger: { providers: [{ src: "./src/own/log", export: "logProvider" }] }, ${plugins(["/src/own/talker.ts", "TalkerPlugin"])}`,
  );
  await expectStarts(page, root, ["logged hello"]);
});

test("the game root wins over the cwd", async ({ page }) => {
  const root = game(
    { "src/own/which.ts": plugin("WhichPlugin", "game") },
    plugins(["./src/own/which", "WhichPlugin"]),
  );
  const other = createCache();
  games.push(other);
  write(other.root, { "src/own/which.ts": plugin("WhichPlugin", "decoy") });
  const before = process.cwd();
  process.chdir(other.root);
  try {
    await expectStarts(page, root, ["game"]);
  } finally {
    process.chdir(before);
  }
});

test("a file outside the root starts", async ({ page }) => {
  const root = game({});
  // A folder beside the game, whose name starts like the one of the game.
  const outside = `${root}-2`;
  games.push({ root: outside, remove: () => rmSync(outside, { recursive: true, force: true }) });
  write(outside, { "shared.ts": plugin("SharedPlugin", "outside") });
  const src = `../${basename(outside)}/shared`;
  write(root, {
    "gwen.config.ts": `export default { mainScene: "main", ${plugins([src, "SharedPlugin"])} };\n`,
  });
  await expectStarts(page, root, ["outside"]);
});

test("a missing file gives one coded error", async ({ page }) => {
  // A build that waits for the feature scan ends only after 30 seconds.
  test.slow();
  // A second page: its modules wait for the feature scan while the entry fails.
  const root = game(
    {
      "other.html": '<script type="module" src="/src/other.ts"></script>\n',
      "src/other.ts": 'import { createEngine } from "@gwenjs/core";\nconsole.log(createEngine);\n',
    },
    plugins(["./src/own/missing", "MissingPlugin"]),
  );
  await expectOneError(page, root, {
    src: "./src/own/missing",
    name: "MissingPlugin",
    file: "src/own/missing",
    pages: ["other.html"],
  });
});

test("a created file starts on reload", async ({ page }) => {
  const root = game({}, plugins(["./src/own/later", "LaterPlugin"]));
  const served = await dev(root, true);
  await page.goto(served.url);
  await expect(page.locator("vite-error-overlay .message-body")).toContainText(CODE);

  write(root, { "src/own/later.ts": plugin("LaterPlugin", "later") });
  await expect
    .poll(async () => {
      await page.goto(served.url);
      await page.waitForTimeout(500);
      return wrote(page);
    })
    .toEqual(["later"]);
  expect(served.terminal.filter((line) => line.includes("server restarted"))).toEqual([]);
});

test("a package is told what to write", async ({ page }) => {
  const name = "fixture-relative-src-kit";
  const root = game({
    [`node_modules/${name}/package.json`]: JSON.stringify({
      name,
      type: "module",
      exports: { "./module": "./module.js" },
    }),
    [`node_modules/${name}/module.js`]: localModule("./plugin", "KitPlugin"),
    // The file is in the package: a module value does not say which file it comes from.
    [`node_modules/${name}/plugin.js`]: plugin("KitPlugin", "kit"),
    "gwen.config.ts": `import kit from "${name}/module";\nexport default { mainScene: "main", modules: [kit] };\n`,
  });
  await expectOneError(page, root, { src: "./plugin", name: "KitPlugin", file: "plugin" });
});

test("an edit swaps the plugin in place", async ({ page }) => {
  const root = game({
    "src/modules/local.ts": localModule("./src/own/swap", "SwapPlugin"),
    "src/own/swap.ts": plugin("SwapPlugin", "v1"),
  });
  const served = await dev(root, true);
  await page.goto(served.url);
  await expect.poll(() => wrote(page)).toEqual(["v1"]);
  // The first frames: the engine runs, and a swap waits for the frame in flight.
  await page.waitForTimeout(1000);

  write(root, { "src/own/swap.ts": plugin("SwapPlugin", "v2") });
  // `v1` is still there: the page did not reload.
  await expect.poll(() => wrote(page)).toEqual(["v1", "v2"]);
});

test("dot and root paths install once", async ({ page }) => {
  const root = game(
    {
      "src/own/a.ts": `(globalThis.__pluginSrc ??= []).push("loaded");\n${plugin("APlugin", "a")}`,
      "src/own/done.ts": plugin("DonePlugin", "done"),
    },
    plugins(
      ["./src/own/a", "APlugin"],
      ["/src/own/a", "APlugin"],
      ["/src/own/done.ts", "DonePlugin"],
    ),
  );
  await expectStarts(page, root, ["loaded", "a", "done"]);
});
