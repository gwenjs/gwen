/** What the optimizer of the dev server is told to pre-bundle and to crawl (#2036). */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger } from "vite";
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
  { declared = [], exclude, entries, input, files }: Game = {},
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-provider-")));
  const lines: string[] = [];
  const customLogger = createLogger("info");
  for (const level of ["info", "warn", "error"] as const) {
    customLogger[level] = (message) => {
      lines.push(message);
    };
  }
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    const names = declared.map(({ fixture }) => `fixture-provider-dev-${fixture}`);
    writeFileSync(
      join(root, "gwen.config.ts"),
      [
        ...names.map((name, index) => `import module${index} from "${name}/module";`),
        `export default { modules: [${names.map((_, index) => `module${index}`).join(", ")}] };`,
        "",
      ].join("\n"),
    );
    mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
    for (const name of packages) {
      symlinkSync(join(workspace, name), join(root, "node_modules", "@gwenjs", name), "dir");
    }
    for (const each of declared) install(root, each);
    for (const [path, content] of Object.entries(files?.(root) ?? {})) {
      mkdirSync(dirname(resolve(root, path)), { recursive: true });
      writeFileSync(resolve(root, path), content);
    }
    server = await createServer({
      root,
      configFile: false,
      customLogger,
      clearScreen: false,
      plugins: gwen(),
      optimizeDeps: {
        ...(exclude === undefined ? {} : { exclude }),
        ...(entries === undefined ? {} : { entries }),
      },
      build: input === undefined ? {} : { rollupOptions: { input } },
      server: { middlewareMode: true, hmr: false, watch: null },
    });
    const client = server.environments.client;
    await client.depsOptimizer?.scanProcessing;
    const { include = [], entries: crawled = [] } = client.config.optimizeDeps;
    const metadata = client.depsOptimizer?.metadata;
    const found = Object.keys({ ...metadata?.optimized, ...metadata?.discovered });
    const external = [client.config.optimizeDeps.rolldownOptions?.external].flat();
    return { include, entries: [crawled].flat(), external, found, lines };
  } finally {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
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
