/**
 * `gwen:dev-strip` and `gwen:features` parse one module text once at most. Real builds, a real
 * builder and a real dev server of the plugins from `src`, and the real parser.
 */
// First: it hooks the load of the parser, which the plugins below import.
import { counted, forgetParses, parseCounts, parsesOf } from "./parse-once-support.js";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBuilder, type InlineConfig, type Plugin } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwenDevStripPlugin } from "../src/plugins/dev-strip.js";
import { gwenFeaturesPlugin } from "../src/plugins/features.js";
import { build, createServer } from "./isolated-server.js";

const STRIP = "gwen:dev-strip";
const FEATURES = "gwen:features";

const roots: string[] = [];
beforeEach(forgetParses);
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

function write(root: string, file: string, lines: readonly string[]): void {
  writeFileSync(join(root, file), `${lines.join("\n")}\n`);
}

/** A temp project with these files. */
function project(files: Readonly<Record<string, readonly string[]>>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-parse-once-")));
  roots.push(root);
  write(root, "package.json", ['{ "private": true, "type": "module" }']);
  for (const [file, lines] of Object.entries(files)) write(root, file, lines);
  return root;
}

/** A library build of `entries`, nothing written. */
function library(
  root: string,
  plugins: Plugin[],
  entries: readonly string[] = ["main.js"],
): InlineConfig {
  const entry = entries.map((file) => join(root, file));
  return {
    root,
    configFile: false,
    logLevel: "silent",
    plugins,
    build: { write: false, minify: false, lib: { entry, formats: ["es"] } },
  };
}

/** Keeps the code of the chunks of the last build, by environment. */
function chunks(): { plugin: Plugin; of(environment?: string): string } {
  const built = new Map<string, string>();
  return {
    plugin: {
      name: "test:chunks",
      generateBundle(_options, bundle) {
        const code = Object.values(bundle).map((item) => (item.type === "chunk" ? item.code : ""));
        built.set(this.environment.name, code.join("\n"));
      },
    },
    of: (environment = "client") => built.get(environment) ?? "",
  };
}

/** A virtual module for each name of `modules`, imported as `virtual:<name>`. */
function virtual(modules: Readonly<Record<string, string>>): Plugin {
  return {
    name: "test:virtual",
    resolveId: (id) => (id.startsWith("virtual:") ? `\0${id.slice("virtual:".length)}` : null),
    load: (id) => (id.startsWith("\0") ? (modules[id.slice(1)] ?? null) : null),
  };
}

const flag = (name: string, flagName: string): string =>
  `export const ${name} = typeof ${flagName} !== "undefined" ? ${flagName} : true;`;

/** The first error of a build that must fail. */
async function failureOf(config: InlineConfig): Promise<object> {
  try {
    await build(config);
  } catch (error) {
    const list: unknown =
      typeof error === "object" && error !== null && "errors" in error ? error.errors : [error];
    const first: unknown = Array.isArray(list) ? list[0] : list;
    if (typeof first === "object" && first !== null) return first;
  }
  throw new Error("the build did not fail");
}

/**
 * The next build of a watcher ends: resolves with no error, rejects with the one it has. An `END`
 * with no `BUNDLE_START` before it is a late event of the build before.
 */
function nextBuild(watcher: unknown): Promise<void> {
  if (typeof watcher !== "object" || watcher === null || !("on" in watcher)) {
    throw new Error("not a watcher");
  }
  const listen = watcher.on;
  if (typeof listen !== "function") throw new Error("not a watcher");
  return new Promise((resolve, reject) => {
    let failed: unknown;
    let started = false;
    let done = false;
    listen.call(watcher, "event", (event: { code: string; error?: unknown }) => {
      if (done) return;
      if (event.code === "BUNDLE_START") started = true;
      if (event.code === "ERROR") failed = event.error;
      if (event.code !== "END" || !started) return;
      done = true;
      if (failed === undefined) resolve();
      else reject(failed);
    });
  });
}

async function close(watcher: unknown): Promise<void> {
  if (typeof watcher !== "object" || watcher === null || !("close" in watcher)) return;
  if (typeof watcher.close === "function") await watcher.close();
}

describe("one parse of a module text", { timeout: 60_000 }, () => {
  it("a build parses a module once per plugin and writes the same text", async () => {
    const root = project({
      "main.js": [
        "// The flag __GWEN_DEV__ gates the log below.",
        "function onPreload() {}",
        "onPreload();",
        'if (__GWEN_DEV__) console.log("dev only");',
        flag("dev", "__GWEN_DEV__"),
        flag("preload", "__GWEN_SCENE_PRELOAD__"),
        flag("stack", "__GWEN_SCENE_STACK__"),
      ],
    });
    const output = chunks();
    await build(
      library(root, [counted(gwenDevStripPlugin()), counted(gwenFeaturesPlugin()), output.plugin]),
    );

    expect([
      parsesOf(STRIP, "function onPreload").length,
      parsesOf(FEATURES, "function onPreload").length,
    ]).toEqual([1, 1]);
    // The chunk as on the base, but the line that names the temp folder.
    const lines = output.of().split("\n");
    expect(lines.filter((line) => line !== "" && !line.includes("gwen-parse-once-"))).toEqual([
      "var dev = false;",
      "var preload = true;",
      "var stack = false;",
      "export { dev, preload, stack };",
    ]);
  });

  it("the features plugin parses no module of a build twice", async () => {
    const root = project({
      "main.js": [
        'import "./uses.js";',
        'import "./flags.js";',
        'import "./legacy.cjs";',
        'import "virtual:level";',
        'import "./bare.js";',
        'export const lazy = () => import("./lazy.js");',
      ],
      "uses.js": ['import "./leaf.js";', "function onPreload() {}", "onPreload();"],
      "flags.js": ['import "./shared.js";', flag("scenes", "__GWEN_SCENES__")],
      "legacy.cjs": ['module.exports = require("./required.cjs");'],
      "required.cjs": ['module.exports = "required";'],
      "lazy.js": ['export const value = "lazy";'],
      "leaf.js": ['globalThis.leaf = "leaf";'],
      "shared.js": ['globalThis.shared = "shared";'],
      "bare.js": ['globalThis.bare = "bare";'],
    });
    const modules = virtual({
      level: 'export { inner } from "virtual:inner";',
      inner: 'export const inner = "inner";',
    });
    await build(library(root, [counted(gwenFeaturesPlugin()), modules]));

    const markers = [
      'import "virtual:level";',
      "onPreload();",
      "__GWEN_SCENES__",
      'require("./required.cjs")',
      'from "virtual:inner"',
    ];
    expect({
      twice: [...parseCounts(FEATURES)].filter(([, count]) => count > 1),
      read: markers.map((marker) => parsesOf(FEATURES, marker).length),
    }).toEqual({ twice: [], read: [1, 1, 1, 1, 1] });

    // With no module that reads a flag, an entry with no import, use or flag is not parsed.
    forgetParses();
    await build(library(root, [counted(gwenFeaturesPlugin())], ["bare.js", "uses.js"]));
    expect([
      parsesOf(FEATURES, "globalThis.bare").length,
      parsesOf(FEATURES, "onPreload();").length,
    ]).toEqual([0, 1]);
  });

  it("the dev server strips a module with one parse", async () => {
    const root = project({
      "main.js": [
        "// Read by __GWEN_DEV__ builds only.",
        "const on = __GWEN_DEV__ && self.debug;",
        'if (on) console.log("measure");',
        flag("dev", "__GWEN_DEV__"),
        "export const raw = __GWEN_DEV__;",
      ],
    });
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      server: { host: "127.0.0.1", hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [counted(gwenDevStripPlugin())],
    });
    try {
      const served = await server.environments.client.transformRequest("/main.js");

      expect(parsesOf(STRIP, 'console.log("measure")')).toHaveLength(1);
      expect(served?.code).toContain("export const dev = true;");
      expect(served?.code).toContain("export const raw = true;");
    } finally {
      await server.close();
    }
  });

  it("a watch rebuild reads the edited text with one parse", async () => {
    const root = project({
      "main.js": ['import "./mod.js";', 'export { scenes } from "./flags.js";'],
      "flags.js": [flag("scenes", "__GWEN_SCENES__")],
      "mod.js": ['import "./one.js";', 'export const value = "first";'],
      "one.js": ['globalThis.one = "one";'],
      "added.js": ['globalThis.added = "added-marker";'],
    });
    const features = gwenFeaturesPlugin();
    const output = chunks();
    const config = library(root, [counted(features), output.plugin]);
    const watcher: unknown = await build({ ...config, build: { ...config.build, watch: {} } });
    try {
      await nextBuild(watcher);
      expect(features.api?.flags().get("scenes")).toBe(false);
      forgetParses();

      const rebuilt = nextBuild(watcher);
      write(root, "mod.js", [
        'import "./added.js";',
        "function onPreload() {}",
        "onPreload();",
        'export const value = "second";',
      ]);
      await rebuilt;

      expect(parsesOf(FEATURES, 'value = "second"')).toHaveLength(1);
      expect(output.of()).toContain("added-marker");
      expect(features.api?.flags().get("scenes")).toBe(true);
    } finally {
      await close(watcher);
    }
  });

  it("two environments keep their own facts", async () => {
    const root = project({
      "main.js": ['import "./shared.js";'],
      "shared.js": ['globalThis.shared = "shared-marker";'],
      "a.js": ['globalThis.a = "only-client";'],
      "b.js": ['globalThis.b = "only-server";'],
    });
    const features = gwenFeaturesPlugin();
    const output = chunks();
    const perEnvironment: Plugin = {
      name: "test:per-environment",
      transform(code, id) {
        if (!id.endsWith("shared.js")) return null;
        if (this.environment.name !== "client") return `import "./b.js";\n${code}`;
        return `import "./a.js";\nfunction onPreload() {}\nonPreload();\n${code}`;
      },
    };
    const options = {
      write: false,
      minify: false,
      rolldownOptions: { input: join(root, "main.js") },
    };
    const builder = await createBuilder({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [counted(features), perEnvironment, output.plugin],
      environments: { client: { build: options }, ssr: { build: options } },
    });
    await Promise.all(
      Object.values(builder.environments).map((environment) => builder.build(environment)),
    );

    const texts = parsesOf(FEATURES, "shared-marker").map((each) =>
      each.text.includes('"./a.js"') ? "client" : "ssr",
    );
    expect(texts.sort()).toEqual(["client", "ssr"]);
    expect([output.of("client"), output.of("ssr")]).toEqual([
      expect.stringContaining("only-client"),
      expect.stringContaining("only-server"),
    ]);
    expect([
      features.api?.flags("client").get("scenePreload"),
      features.api?.flags("ssr").get("scenePreload"),
    ]).toEqual([true, false]);
  });

  it("a text changed after the features plugin is parsed again", async () => {
    const root = project({
      "main.js": ['import "./mod.js";', 'export { scenes } from "./flags.js";'],
      "flags.js": [flag("scenes", "__GWEN_SCENES__")],
      "mod.js": ["function onPreload() {}", "onPreload();", 'export const note = "require";'],
      "added.js": ["export {};"],
    });
    const later: Plugin = {
      name: "test:later",
      enforce: "post",
      transform: {
        order: "post",
        handler: (code, id) => (id.endsWith("mod.js") ? `import "./added.js";\n${code}` : null),
      },
      load(id) {
        if (id.endsWith("added.js")) throw new Error("added boom");
        return null;
      },
    };
    const start = performance.now();
    const failure = await failureOf(library(root, [counted(gwenFeaturesPlugin()), later]));

    // The added import is read: its failure stops the scan, which `flags.js` waits for.
    expect(failure).toMatchObject({ message: expect.stringContaining("added boom") });
    expect(performance.now() - start).toBeLessThan(5_000);
    const parsed = parsesOf(FEATURES, 'note = "require"');
    expect(parsed.map((each) => each.text.includes("./added.js"))).toEqual([false, true]);
  });

  it("a refused module keeps its error place with one strip parse", async () => {
    const used = project({
      "main.js": ["if (__GWEN_DEV__) {}", "function onPreload() {}", "onPreload(;"],
    });
    const read = project({
      "main.js": [flag("scenes", "__GWEN_SCENES__"), "if (__GWEN_DEV__) {}", "export const = 1;"],
    });
    const cases = [
      { root: used, marker: "onPreload(;", loc: { file: "main.js", line: 3, column: 10 } },
      {
        root: read,
        marker: "export const = 1;",
        loc: { file: join(read, "main.js"), line: 3, column: 13 },
      },
    ];
    for (const { root, marker, loc } of cases) {
      forgetParses();
      const failure = await failureOf(
        library(root, [counted(gwenDevStripPlugin()), counted(gwenFeaturesPlugin())]),
      );

      expect(failure).toMatchObject({
        plugin: FEATURES,
        pluginCode: "VITE:TRANSFORM_PARSE_FAILED",
        loc,
      });
      expect(parsesOf(STRIP, marker)).toHaveLength(1);
    }
  });
});
