/** What the optimizer of the dev server is told to pre-bundle and to crawl (#2036). */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createLogger, type AliasOptions, type Plugin } from "vite";
import { expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer } from "./isolated-server.js";

const workspace = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));

/** A fixture package of a game: copied into `node_modules`, or beside it and linked there. */
interface Declared {
  readonly fixture: "state" | "writer";
  readonly linked?: boolean;
}

interface Game {
  readonly declared?: readonly Declared[];
  /** The `optimizeDeps.exclude` of the config of the game. */
  readonly exclude?: string[];
  /** The `optimizeDeps.entries` of the config of the game. */
  readonly entries?: string[];
  /** The `build.rollupOptions.input` of the config of the game. */
  readonly input?: string;
  /** Written in the game, by path from its root or absolute. */
  readonly files?: (root: string) => Record<string, string>;
  /** The game sits in this folder of the temporary one. */
  readonly folder?: string;
  /** The `resolve.alias` of the config of the game, from its root. */
  readonly alias?: (root: string) => AliasOptions;
  /** The plugins of the game, after those of `gwen()`. */
  readonly plugins?: Plugin[];
  /** Starts of the server on one cache: the second one is warm. */
  readonly starts?: number;
  /** The server opens the game through a symbolic link to it. Needs a `folder`. */
  readonly linked?: boolean;
}

function install(root: string, { fixture, linked }: Declared): void {
  const name = `fixture-provider-dev-${fixture}`;
  const installed = join(root, "node_modules", name);
  const folder = linked === true ? join(root, "linked", name) : installed;
  cpSync(join(fixtures, `provider-dev-${fixture}`), folder, { recursive: true });
  if (linked === true) symlinkSync(folder, installed, "dir");
}

/** The client lists and the log of a dev server of a game that links `packages`. */
async function optimizerOf(
  packages: readonly string[],
  {
    declared = [],
    exclude,
    entries,
    input,
    files,
    folder = ".",
    alias,
    plugins = [],
    starts = 1,
    linked = false,
  }: Game = {},
) {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), "gwen-provider-")));
  const root = join(temporary, folder);
  const lines: string[] = [];
  /** The lines GWEN warns of, over every start. */
  const warned: string[] = [];
  const customLogger = createLogger("info");
  for (const level of ["info", "warn", "error"] as const) {
    customLogger[level] = (message) => {
      lines.push(message);
      if (level === "warn" && message.startsWith("[gwen-vite]")) warned.push(message);
    };
  }
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  let warm = false;
  try {
    const names = declared.map(({ fixture }) => `fixture-provider-dev-${fixture}`);
    mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
    writeFileSync(
      join(root, "gwen.config.ts"),
      [
        ...names.map((name, index) => `import module${index} from "${name}/module";`),
        `export default { modules: [${names.map((_, index) => `module${index}`).join(", ")}] };`,
        "",
      ].join("\n"),
    );
    for (const name of packages) {
      symlinkSync(join(workspace, name), join(root, "node_modules", "@gwenjs", name), "dir");
    }
    for (const each of declared) install(root, each);
    for (const [path, content] of Object.entries(files?.(root) ?? {})) {
      mkdirSync(dirname(resolve(root, path)), { recursive: true });
      writeFileSync(resolve(root, path), content);
    }
    const cacheDir = join(root, "node_modules", ".vite");
    const opened = linked ? join(temporary, "link") : root;
    if (linked) symlinkSync(root, opened, "dir");
    const start = () =>
      createServer({
        root: opened,
        configFile: false,
        customLogger,
        clearScreen: false,
        cacheDir,
        plugins: [gwen(), ...plugins],
        resolve: alias === undefined ? {} : { alias: alias(root) },
        optimizeDeps: {
          ...(exclude === undefined ? {} : { exclude }),
          ...(entries === undefined ? {} : { entries }),
        },
        build: input === undefined ? {} : { rollupOptions: { input } },
        server: { middlewareMode: true, hmr: false, watch: null },
      });
    server = await start();
    for (let started = 1; started < starts; started += 1) {
      await server.environments.client.depsOptimizer?.scanProcessing;
      const metadata = join(cacheDir, "deps", "_metadata.json");
      await expect.poll(() => existsSync(metadata), { timeout: 30_000 }).toBe(true);
      warm = true;
      await server.close();
      server = await start();
    }
    const client = server.environments.client;
    await client.depsOptimizer?.scanProcessing;
    const { include = [], entries: crawled = [] } = client.config.optimizeDeps;
    const metadata = client.depsOptimizer?.metadata;
    const found = Object.keys({ ...metadata?.optimized, ...metadata?.discovered });
    const external = [client.config.optimizeDeps.rolldownOptions?.external].flat();
    const entriesRead = [crawled].flat();
    return { include, entries: entriesRead, external, found, lines, warned: warned.sort(), warm };
  } finally {
    await server?.close();
    rmSync(temporary, { recursive: true, force: true });
  }
}

const unresolved = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes("Failed to resolve dependency"));

it("a provider is included only when it resolves from the game root", async () => {
  const withApp = await optimizerOf(["core", "kit", "app"]);
  expect(withApp.include).toContain("@gwenjs/app > @gwenjs/renderer-core");
  expect(unresolved(withApp.lines)).toEqual([]);

  const withoutApp = await optimizerOf(["core", "kit"]);
  expect(withoutApp.include.filter((id) => id.startsWith("@gwenjs/app > "))).toEqual([]);
  expect(unresolved(withoutApp.lines)).toEqual([]);
}, 60_000);

const declaredIds = (include: readonly string[]): string[] =>
  include.filter((id) => id.startsWith("fixture-provider-dev-"));

it("an installed declared package is included, unless linked or excluded", async () => {
  const links = ["core", "kit", "app"];
  const writer = "fixture-provider-dev-writer";

  const mixed = await optimizerOf(links, {
    declared: [{ fixture: "state", linked: true }, { fixture: "writer" }],
  });
  expect(declaredIds(mixed.include)).toEqual([writer]);

  const excluded = await optimizerOf(links, {
    declared: [{ fixture: "state" }, { fixture: "writer" }],
    exclude: [writer],
  });
  expect(declaredIds(excluded.include)).toEqual(["fixture-provider-dev-state"]);
}, 60_000);

it("the crawl keeps the html pages, the build input or the entries of the config", async () => {
  const links = ["core", "kit", "app"];
  const scenes = "src/scenes/*.ts";

  const pages = await optimizerOf(links);
  expect(pages.entries).toEqual(expect.arrayContaining(["**/*.html", scenes]));

  const listed = await optimizerOf(links, { entries: ["pages/a.html"] });
  expect(listed.entries).toEqual(expect.arrayContaining(["pages/a.html", scenes]));
  expect(listed.entries).not.toContain("**/*.html");

  const built = await optimizerOf(links, { input: "pages/b.html" });
  expect(built.entries).toEqual(expect.arrayContaining(["pages/b.html", scenes]));
  expect(built.entries).not.toContain("**/*.html");
}, 60_000);

it("the crawl patterns are written from a moved root", async () => {
  const links = ["core", "kit", "app"];
  const libs = ["draft", "own", "page", "scene"].map((name) => `fixture-lib-${name}`);
  /** `/own/x.ts` is in `pages`, the root of Vite; the other files are in the game. */
  const files =
    (pages: string, vite: (root: string) => string = () => "") =>
    (root: string): Record<string, string> => ({
      ...libs.reduce((all, lib) => ({ ...all, ...dependency(lib) }), {}),
      "gwen.config.ts": [
        "export default {",
        '  plugins: [{ src: "./src/own/y", export: "Y" }, { src: "/own/x.ts", export: "X" }],',
        vite(root),
        "};",
        "",
      ].join("\n"),
      "src/own/y.ts": 'import "fixture-lib-own";\n',
      "src/scenes/main.ts": scene('import "fixture-lib-scene";'),
      "src/scenes/_draft.ts": 'import "fixture-lib-draft";\n',
      [`${pages}/own/x.ts`]: 'import "fixture-lib-page";\n',
    });
  const html = ["**/*.html", "!**/__tests__/**", "!**/coverage/**"];
  const patterns = (src: string): string[] => [
    `${src}/scenes/*.ts`,
    `!${src}/scenes/_*`,
    `${src}/plugins/*.{ts,tsx}`,
    `!${src}/plugins/*.{test.ts,test.tsx,d.ts}`,
    `${src}/own/y.ts`,
    "own/x.ts",
  ];

  const web = (root: string): string => `  vite: { root: ${JSON.stringify(join(root, "web"))} },`;
  const moved = await optimizerOf(links, { files: files("web", web) });
  expect(moved.entries).toEqual([...html, ...patterns("../src")]);
  expect(moved.found.filter((id) => libs.includes(id)).sort()).toEqual(libs.slice(1));

  const through = await optimizerOf(links, { folder: "game", linked: true, files: files(".") });
  expect(through.entries).toEqual([...html, ...patterns("src")]);
}, 60_000);

/** The files of a plain dependency `name` installed in `at`. */
const dependency = (name: string, at = "."): Record<string, string> => ({
  [`${at}/node_modules/${name}/package.json`]: JSON.stringify({
    name,
    type: "module",
    exports: { ".": "./index.js", "./sub": "./index.js" },
  }),
  [`${at}/node_modules/${name}/index.js`]: "export const value = 1;\n",
});

it("the first run reads the path plugins and the auto-imports of a module", async () => {
  const outside = realpathSync(mkdtempSync(join(tmpdir(), "gwen-outside-")));
  const state = "fixture-provider-dev-state";
  try {
    const game = await optimizerOf(["core", "kit", "app"], {
      declared: [{ fixture: "state", linked: true }],
      exclude: ["fixture-excluded"],
      files: (root) => {
        const rows = [
          { src: "/src/own/rooted.ts" },
          { src: join(root, "src/own/inside.ts") },
          { src: join(outside, "outside.ts") },
          { src: "/src/own/screen.ts", name: "gwen:screen" },
        ];
        const from = ["fixture-auto/sub", state, "fixture-excluded", "fixture-gone/sub"];
        const autoImports = from.map((each, index) => ({ name: `use${index}`, from: each }));
        return {
          ...dependency("fixture-auto"),
          ...dependency("fixture-excluded"),
          ...dependency("fixture-lib-rooted"),
          ...dependency("fixture-lib-inside"),
          ...dependency("fixture-lib-screen"),
          ...dependency("fixture-lib-outside", outside),
          "src/own/rooted.ts": 'import "fixture-lib-rooted";\n',
          "src/own/inside.ts": 'import "fixture-lib-inside";\n',
          "src/own/screen.ts": 'import "fixture-lib-screen";\n',
          [join(outside, "outside.ts")]: 'import "fixture-lib-outside";\n',
          "src/modules/own.ts": [
            'import { defineGwenModule } from "@gwenjs/kit/module";',
            "export default defineGwenModule({",
            '  meta: { name: "own" },',
            "  setup(_options, kit) {",
            `    for (const row of ${JSON.stringify(rows)}) kit.addPlugin(row);`,
            `    kit.addAutoImports(${JSON.stringify(autoImports)});`,
            "  },",
            "});",
          ].join("\n"),
        };
      },
    });
    const crawled = ["inside", "outside", "rooted", "screen"].map((name) => `fixture-lib-${name}`);
    expect(game.found).toEqual(expect.arrayContaining(crawled));
    expect(game.include.filter((id) => id.startsWith("fixture-"))).toEqual(["fixture-auto/sub"]);
    expect(unresolved(game.lines)).toEqual([]);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
}, 60_000);

const LINKED_STATE = "linked/fixture-provider-dev-state";
/** A game source: with none, nor a page, there is no crawl. */
const scene = (...imports: readonly string[]): string =>
  [
    'import { defineScene } from "@gwenjs/core/scene";',
    ...imports,
    'export const main = defineScene("main", () => {});',
  ].join("\n");
const scanFailures = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes("Failed to run dependency scan"));

it("an import of a linked package that resolves nowhere leaves the rest of the crawl", async () => {
  const game = await optimizerOf(["core", "kit", "app"], {
    declared: [{ fixture: "state", linked: true }],
    files: () => ({
      ...dependency("fixture-lib-linked"),
      "src/scenes/main.ts": scene(),
      [`${LINKED_STATE}/index.js`]: [
        'import { value } from "fixture-lib-linked";',
        "export const StatePlugin = value;",
        'export const lazy = () => import("./adapter.js");',
      ].join("\n"),
      // A package, a file and a subpath that are not there.
      [`${LINKED_STATE}/adapter.js`]: [
        'import "fixture-missing-peer";',
        'import "./missing.js";',
        'import "fixture-lib-linked/missing";',
      ].join("\n"),
    }),
  });
  expect(scanFailures(game.lines)).toEqual([]);
  expect(game.found).toContain("fixture-lib-linked");
}, 60_000);

it("a linked package that does not resolve leaves the crawl of the game sources", async () => {
  const game = await optimizerOf(["core", "kit", "app"], {
    declared: [{ fixture: "state", linked: true }],
    files: () => ({
      ...dependency("fixture-lib-scene"),
      "src/scenes/main.ts": scene('import "fixture-lib-scene";'),
      // Its `dist` is not built.
      [`${LINKED_STATE}/package.json`]: JSON.stringify({
        name: "fixture-provider-dev-state",
        type: "module",
        exports: { ".": "./dist/index.js", "./module": "./module.js" },
      }),
    }),
  });
  expect(scanFailures(game.lines)).toEqual([]);
  expect(game.found).toContain("fixture-lib-scene");
}, 60_000);

/** A local module of the game that implements each contract entry of `links`. */
const implementing = (links: Record<string, string>): Record<string, string> => ({
  "src/modules/draw.ts": `export default { meta: { name: "draw" }, implements: ${JSON.stringify(links)}, setup() {} };\n`,
});

it("the file of an installed package behind a contract link is included", async () => {
  const game = await optimizerOf(["core", "kit", "app"], {
    files: () => ({
      ...dependency("fixture-draw"),
      ...implementing({ visual: "fixture-draw/sub" }),
    }),
  });
  expect(game.include).toContain("fixture-draw/sub");
}, 60_000);

it("the file of a linked package behind a contract link is kept as an import and crawled", async () => {
  const file = "fixture-provider-dev-state/visual";
  const game = await optimizerOf(["core", "kit", "app"], {
    declared: [{ fixture: "state", linked: true }],
    files: () => ({
      ...dependency("fixture-lib-visual"),
      ...implementing({ visual: file }),
      "src/scenes/main.ts": scene(),
      [`${LINKED_STATE}/package.json`]: JSON.stringify({
        name: "fixture-provider-dev-state",
        type: "module",
        exports: { ".": "./index.js", "./module": "./module.js", "./visual": "./visual.js" },
      }),
      [`${LINKED_STATE}/visual.js`]: 'import "fixture-lib-visual";\n',
    }),
  });
  expect(game.include).not.toContain(file);
  expect.soft(game.external).toContain(file);
  expect(game.found).toContain("fixture-lib-visual");
}, 60_000);

it("a contract link that is a path from the root is crawled", async () => {
  const game = await optimizerOf(["core", "kit", "app"], {
    files: () => ({
      ...dependency("fixture-lib-path"),
      ...implementing({ visual: "/src/draw/visual.ts" }),
      "src/draw/visual.ts": 'import "fixture-lib-path";\n',
    }),
  });
  expect(game.found).toContain("fixture-lib-path");
}, 60_000);

it("an excluded or unresolved contract link is not included", async () => {
  const game = await optimizerOf(["core", "kit", "app"], {
    exclude: ["fixture-excluded"],
    files: () => ({
      ...dependency("fixture-draw"),
      ...dependency("fixture-excluded"),
      ...implementing({
        visual: "fixture-draw/sub",
        audio: "fixture-excluded/sub",
        net: "fixture-gone/sub",
      }),
    }),
  });
  expect(game.include.filter((id) => id.startsWith("fixture-"))).toEqual(["fixture-draw/sub"]);
  expect(unresolved(game.lines)).toEqual([]);
}, 60_000);

const OWN = "fixture-own";
/** The `package.json` of a package named `name`, with its `exports` if given. */
const manifest = (name: string, exports?: string): string =>
  JSON.stringify({ name, type: "module", exports });
/** A local module of the game with a plugin row for each of `sources`. */
const adding = (...sources: readonly string[]): Record<string, string> => ({
  "src/modules/rows.ts": `export default { meta: { name: "rows" }, setup(_options, kit) { for (const src of ${JSON.stringify(sources)}) kit.addPlugin({ src }); } };\n`,
});
const unresolvedRow = (name: string): string =>
  `[gwen-vite] The package "${name}" does not resolve: install it, build it or check its "exports".`;

it("a package that resolves nowhere warns one line, cold and warm", async () => {
  const links = ["core", "kit", "app"];
  const state = "fixture-provider-dev-state";
  const virtual: Plugin = {
    name: "fixture-virtual",
    resolveId: (id) => (id === "virtual:fixture-row" ? `\0${id}` : null),
  };
  /** Its `buildStart` fills its table of ids, as a plugin that reads files first does. */
  const late = new Set<string>();
  const lateVirtual: Plugin = {
    name: "fixture-late-virtual",
    async buildStart() {
      late.clear();
      await setTimeout(50);
      late.add("virtual:fixture-late");
    },
    resolveId: (id) => (late.has(id) ? `\0${id}` : null),
  };
  const broken = await optimizerOf(links, {
    declared: [{ fixture: "state", linked: true }, { fixture: "writer" }],
    starts: 2,
    alias: (root) => ({ "fixture-alias": join(root, "src/alias.ts") }),
    plugins: [virtual, lateVirtual],
    files: () => ({
      // The own package is not built, and a built copy of it is installed.
      "package.json": manifest(OWN, "./dist/index.js"),
      ...dependency(OWN),
      [`${LINKED_STATE}/package.json`]: JSON.stringify({
        name: state,
        type: "module",
        exports: { ".": "./dist/index.js", "./module": "./module.js" },
      }),
      "src/alias.ts": "export default 1;\n",
      ...adding(
        "fixture-gone",
        OWN,
        "fixture-alias",
        "virtual:fixture-row",
        "virtual:fixture-late",
        "@gwenjs/renderer-core",
      ),
      "src/modules/unused.ts":
        'export default { meta: { name: "unused" }, setup(_options, kit) { kit.addAutoImports([{ name: "useUnused", from: "fixture-unused" }]); } };\n',
    }),
  });
  expect(broken.warm).toBe(true);
  const names = ["fixture-gone", OWN, state];
  expect(broken.warned).toEqual(
    names.flatMap((name) => [unresolvedRow(name), unresolvedRow(name)]),
  );

  const resolving = await optimizerOf(links, {
    declared: [{ fixture: "state", linked: true }, { fixture: "writer" }],
    files: () => ({
      "package.json": manifest(OWN, "./index.js"),
      "index.js": "export const value = 1;\n",
      ...adding(OWN),
    }),
  });
  expect(resolving.warned).toEqual([]);
}, 60_000);

it("each kind of row that resolves nowhere warns once", async () => {
  const started = optimizerOf(["core", "kit", "app"], {
    files: () => ({
      "package.json": manifest(OWN, "./index.js"),
      "index.js": "export const value = 1;\n",
      ...dependency("fixture-installed"),
      "gwen.config.ts": [
        "export default {",
        "  plugins: [",
        '    { src: "fixture-gone-plugin" },',
        '    { src: "fixture-pair" },',
        '    { src: "fixture-installed/unlisted" },',
        `    { src: "${OWN}/unlisted" },`,
        "  ],",
        '  logger: { providers: [{ src: "fixture-gone-logger", export: "logProvider" }] },',
        "};",
        "",
      ].join("\n"),
      ...adding("fixture-gone-module"),
      ...implementing({ visual: "fixture-gone-link/visual", audio: "fixture-pair/sub" }),
    }),
  });
  const names = [
    "fixture-gone-link",
    "fixture-gone-logger",
    "fixture-gone-module",
    "fixture-gone-plugin",
    "fixture-installed",
    OWN,
    "fixture-pair",
  ];
  // The server starts, and warns.
  await expect(started).resolves.toMatchObject({ warned: names.map(unresolvedRow) });
}, 60_000);

it("the nearest package.json names the own package and wins over node_modules", async () => {
  /** Whether the optimizer keeps the package as an import, and pre-bundles it. */
  const keptAndIncluded = async (nearest: Record<string, string>) => {
    const game = await optimizerOf(["core", "kit", "app"], {
      folder: "game",
      files: () => ({
        "../package.json": manifest(OWN, "./index.js"),
        "../index.js": "export const value = 1;\n",
        ...dependency(OWN),
        ...adding(OWN),
        ...nearest,
      }),
    });
    return [game.external.includes(OWN), game.include.includes(OWN)];
  };

  // The game has no `package.json`: the one of the repository is the nearest.
  expect(await keptAndIncluded({})).toEqual([true, false]);
  const other = { "package.json": manifest("fixture-other", "./index.js") };
  expect(await keptAndIncluded(other)).toEqual([false, true]);
  expect(await keptAndIncluded({ "package.json": manifest(OWN) })).toEqual([false, true]);
}, 60_000);
