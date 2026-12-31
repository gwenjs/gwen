/**
 * A game whose `vite.root` is `web` runs its `src` (#2337): built, and on the dev server, with
 * Vite given what `gwen dev` and `gwen build` give it. A cold dev server can load the page twice.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as listenOn } from "node:net";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { build, createLogger, createServer, preview } from "vite";
import { gwen } from "@gwenjs/vite";
import {
  createGame,
  expectOneColdLoad,
  linkWorkspace,
  serveDev,
  type Game,
  type GamePackage,
  type Served,
} from "./provider-dev-support";

declare global {
  /** What the files of the game wrote in the page. */
  var __src: string[] | undefined;
  var __stay: boolean | undefined;
  var __tag: (() => string | undefined) | undefined;
  var __providerDevLinked: number | undefined;
  var __providerDevShared: unknown;
}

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

const config = (root: string, keys: string, main = "main"): string =>
  `export default { mainScene: "${main}", ${keys} vite: { root: ${JSON.stringify(join(root, "web"))} } };\n`;

const IMPORT = 'import { defineScene, onEnter } from "@gwenjs/core/scene";\n';
const mark = (text: string): string => `(globalThis.__src ??= []).push("${text}")`;
const scene = (name: string, wrote: string): string =>
  `${IMPORT}export default defineScene("${name}", () => onEnter(() => void ${mark(wrote)}));\n`;
const plugin = (wrote: string): string =>
  `export default () => ({ name: "${wrote}", setup() { ${mark(wrote)}; } });\n`;

/** A game with its page in `web` and `files`. */
function game(files: Readonly<Record<string, string>>, keys = ""): string {
  const made = createGame({
    packages: [],
    links: ["renderer-core"],
    files: {
      "src/scenes/main.ts": scene("main", "scene"),
      "web/index.html":
        '<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>',
      ...files,
    },
  });
  games.push(made);
  write(made.root, { "gwen.config.ts": config(made.root, keys) });
  return made.root;
}

/** The files of a plain dependency `name` of the game. */
const dependency = (name: string): Record<string, string> => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({
    name,
    type: "module",
    exports: "./index.js",
  }),
  [`node_modules/${name}/index.js`]: "export const value = 1;\n",
});

/** A dev server with no watcher, for a test that edits nothing. */
async function cold(root: string): Promise<Served> {
  const served = await serveDev(root);
  servers.push(served);
  return served;
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = listenOn();
    probe.on("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

async function dev(root: string): Promise<Served> {
  const port = await freePort();
  const terminal: string[] = [];
  const customLogger = createLogger("info");
  for (const level of ["info", "warn", "error"] as const) {
    customLogger[level] = (message) => void terminal.push(message);
  }
  const server = await createServer({
    root,
    configFile: false,
    customLogger,
    clearScreen: false,
    plugins: gwen({ root }),
    server: { host: "127.0.0.1", port, strictPort: true, forwardConsole: false },
  });
  await server.listen();
  const served = { url: `http://127.0.0.1:${port}/`, terminal, close: () => server.close() };
  servers.push(served);
  return served;
}

/** Builds `root` and serves it. `failure` is the message of a failed build, else `""`. */
async function built(root: string): Promise<{ failure: string; url: string }> {
  // Vite sets NODE_ENV for a build and for a preview: the next dev server must not inherit it.
  const mode = process.env["NODE_ENV"];
  try {
    await build({ root, configFile: false, logLevel: "silent", plugins: gwen({ root }) });
    const port = await freePort();
    const server = await preview({
      root: join(root, "web"),
      configFile: false,
      logLevel: "silent",
      preview: { host: "127.0.0.1", port, strictPort: true },
    });
    const url = `http://127.0.0.1:${port}/`;
    servers.push({ url, terminal: [], close: () => server.close() });
    return { failure: "", url };
  } catch (error: unknown) {
    return { failure: error instanceof Error ? error.message : String(error), url: "" };
  } finally {
    if (mode === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = mode;
  }
}

/** What the page wrote. A reload destroys the context mid-read: the caller polls again. */
async function wrote(page: Page): Promise<readonly string[]> {
  try {
    return await page.evaluate(() => globalThis.__src ?? []);
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes("Execution context was destroyed")) {
      return [];
    }
    throw error;
  }
}

/** The built game, then the one of the dev server, write `expected`. `seen` reads more of each. */
async function expectStarts(
  page: Page,
  root: string,
  expected: readonly string[],
  seen: () => Promise<void> = async () => {},
): Promise<void> {
  const build = await built(root);
  expect(build.failure).toBe("");
  for (const url of [build.url, (await dev(root)).url]) {
    await page.goto(url);
    await expect.poll(() => wrote(page), { message: url }).toEqual(expected);
    await seen();
  }
}

test("src runs", async ({ page }) => {
  const root = game({ "src/plugins/hud.ts": plugin("plugin") });
  await expectStarts(page, root, ["plugin", "scene"]);
});

test("src wins", async ({ page }) => {
  const root = game({
    "src/plugins/hud.ts": plugin("plugin"),
    "web/src/scenes/main.ts": scene("main", "scene of web"),
    "web/src/plugins/hud.ts": plugin("plugin of web"),
  });
  await expectStarts(page, root, ["plugin", "scene"]);
});

/** An actor, a local module and its plugin, a layout and a hook file in `src`, marked `of`. */
function writeKinds(src: string, of: string, hooks: string): void {
  write(src, {
    "actors/hero.ts": `import { defineActor, definePrefab } from "@gwenjs/core/actor";
export const Hero = defineActor(definePrefab([]), () => ({}));
${mark(`actor of ${of}`)};
`,
    "layouts/level.ts": `import { defineLayout } from "@gwenjs/core/actor";
export const Level = defineLayout(() => ({}));
${mark(`layout of ${of}`)};
`,
    "modules/score.ts": `export default {
  meta: { name: "score" },
  mark: "module listed of ${of}",
  setup(_, kit) { kit.addPlugin({ src: ${JSON.stringify(join(src, "own/score.ts"))} }); },
};
`,
    "own/score.ts": plugin(`module plugin of ${of}`),
    "hooks.ts": `import { defineHooks } from "@gwenjs/core";
export const ${hooks} = defineHooks({});
`,
  });
}

test("src kinds win", async ({ page }) => {
  const root = game({
    "src/plugins/found.ts": `import { actors } from "virtual:gwen/actors";
import { layouts } from "virtual:gwen/layouts";
import { modules } from "virtual:gwen/local-modules";
export default () => ({
  name: "found",
  async setup() {
    for (const load of [...actors, ...Object.values(layouts)]) await load();
    for (const each of modules) (globalThis.__src ??= []).push(each.mark);
  },
});
`,
  });
  writeKinds(join(root, "src"), "src", "SrcHooks");
  writeKinds(join(root, "web/src"), "web", "WebHooks");
  // `gwen()` has none of the three virtual modules: the game adds their plugins.
  linkWorkspace(root, ["vite"]);
  write(root, {
    "gwen.config.ts": `import { gwenVitePlugin } from "@gwenjs/vite";
const found = ["gwen:actor", "gwen:layout", "gwen:local-modules"];
const plugins = gwenVitePlugin({ actors: {}, layout: {} }).filter((each) => found.includes(each.name));
export default { mainScene: "main", vite: { root: ${JSON.stringify(join(root, "web"))}, plugins } };
`,
  });
  const types = join(root, ".gwen/types/hooks.d.ts");

  const expectSrcKinds = async (url: string): Promise<void> => {
    await page.goto(url);
    await expect
      .poll(() => wrote(page), { message: url })
      .toEqual([
        "module plugin of src",
        "actor of src",
        "layout of src",
        "module listed of src",
        "scene",
      ]);
    const hooks = existsSync(types) ? readFileSync(types, "utf8") : "";
    expect(hooks, url).toContain("typeof SrcHooks");
    expect(hooks, url).not.toContain("WebHooks");
    expect(existsSync(join(root, "web/.gwen")), url).toBe(false);
  };

  const made = await built(root);
  expect(made.failure).toBe("");
  await expectSrcKinds(made.url);
  rmSync(types);
  await expectSrcKinds((await dev(root)).url);
});

test("actor hot", async ({ page }) => {
  const actor = (tag: string): string =>
    `import { defineActor, definePrefab } from "@gwenjs/core/actor";
const Prefab = definePrefab([]);
export const Hero = defineActor(Prefab, () => ({ tag: "${tag}" }));
`;
  const root = game({
    "src/actors/hero.ts": actor("v1"),
    "src/scenes/main.ts": `${IMPORT}import { useActor } from "@gwenjs/core/actor";
import { Hero } from "../actors/hero";
export default defineScene("main", () => {
  const heroes = useActor(Hero);
  globalThis.__tag = () => Hero._instances.get(heroes.spawn())?.api?.tag;
  onEnter(() => void ${mark("scene")});
});
`,
  });
  const served = await dev(root);
  await page.goto(served.url);
  const tag = () => page.evaluate(() => globalThis.__tag?.());
  await expect.poll(() => wrote(page)).toEqual(["scene"]);
  await expect.poll(tag).toBe("v1");
  await page.evaluate(() => void (globalThis.__stay = true));

  write(root, { "src/actors/hero.ts": actor("v2") });
  await expect.poll(tag).toBe("v2");
  expect(await page.evaluate(() => globalThis.__stay)).toBe(true);
});

test("dev saves", async ({ page }) => {
  const root = game({});
  const served = await dev(root);
  await page.goto(served.url);
  await expect.poll(() => wrote(page)).toEqual(["scene"]);

  write(root, { "src/scenes/main.ts": scene("main", "saved") });
  await expect.poll(() => wrote(page)).toContain("saved");

  write(root, { "src/scenes/extra.ts": scene("extra", "extra") });
  // The new scene reloads the page: the mark of this one goes.
  await expect.poll(async () => (await wrote(page)).join()).toBe("saved");
});

test("css and src load", async ({ page }) => {
  const root = game(
    {
      "src/look.css": "body { color: rgb(1, 2, 3); }\n",
      "src/own/hud.ts": `export const Hud = () => ({ name: "hud", setup() { ${mark("own")}; } });\n`,
    },
    'globalCss: ["./src/look.css"], plugins: [{ src: "./src/own/hud", export: "Hud" }],',
  );
  await expectStarts(page, root, ["own", "scene"], async () => {
    await expect(page.locator("body")).toHaveCSS("color", "rgb(1, 2, 3)");
  });
});

test("cold scene and plugin", async ({ page }) => {
  const [inScene, inPlugin] = ["fixture-provider-dev-lib-scene", "fixture-provider-dev-lib-plugin"];
  const root = game({
    ...dependency(inScene),
    ...dependency(inPlugin),
    "src/scenes/main.ts": `${IMPORT}import { value } from "${inScene}";
export default defineScene("main", () => onEnter(() => value === 1 && ${mark("scene")}));
`,
    "src/plugins/hud.ts": `import { value } from "${inPlugin}";
export default () => ({ name: "hud", setup() { value === 1 && ${mark("plugin")}; } });
`,
  });
  await expectOneColdLoad(page, root, await cold(root), {
    ids: [inScene, inPlugin],
    read: () => globalThis.__src,
    value: ["plugin", "scene"],
  });
});

test("cold module packages", async ({ page }) => {
  const packages: readonly GamePackage[] = [
    { fixture: "linked", linked: true, built: true },
    { fixture: "sharer" },
  ];
  const lib = "fixture-provider-dev-lib";
  const made = createGame({
    packages,
    links: ["renderer-core"],
    files: { ...dependency(lib), ...dependency(`${lib}-declared`), "web/.keep": "" },
  });
  games.push(made);
  write(made.root, {
    "gwen.config.ts": [
      'import linked from "fixture-provider-dev-linked/module";',
      'import sharer from "fixture-provider-dev-sharer/module";',
      config(made.root, "modules: [linked, sharer],"),
    ].join("\n"),
  });
  await expectOneColdLoad(page, made.root, await cold(made.root), {
    ids: [lib],
    read: () => [globalThis.__providerDevLinked, globalThis.__providerDevShared !== undefined],
    value: [1, true],
  });
});

test("config saved restarts", async ({ page }) => {
  const root = game({ "src/scenes/extra.ts": scene("extra", "extra") });
  const served = await dev(root);
  await page.goto(served.url);
  await expect.poll(() => wrote(page)).toEqual(["scene"]);
  const restarts = () => served.terminal.filter((line) => line.includes("server restarted")).length;

  for (const [count, main, written] of [
    [1, "extra", "extra"],
    [2, "main", "scene"],
  ] as const) {
    write(root, { "gwen.config.ts": config(root, "", main) });
    await expect.poll(restarts).toBe(count);
    await page.goto(served.url);
    await expect.poll(() => wrote(page)).toEqual([written]);
  }
});

test("new plugin runs", async ({ page }) => {
  const root = game({});
  const served = await dev(root);
  await page.goto(served.url);
  await expect.poll(() => wrote(page)).toEqual(["scene"]);
  // The first scan of the watcher, over in seconds, would see the folder with no watch of it.
  await page.waitForTimeout(3000);

  write(root, { "src/plugins/late.ts": plugin("late") });
  await expect.poll(() => wrote(page)).toEqual(["late", "scene"]);
});
