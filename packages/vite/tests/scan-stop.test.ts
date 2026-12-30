/**
 * A module that fails lets the feature scan go: the build ends at once, with its error only.
 * Real `gwen()` builds of temp games. Each one builds the generated entry, so the module that
 * reads a flag is reached by another module than the failing scene.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBuilder, type InlineConfig, type Plugin } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { realClock } from "../src/features/graph.js";
import { gwenFeaturesPlugin } from "../src/plugins/features.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";
import {
  type Caller,
  type Deadline,
  deadline,
  forcedOrder,
  gate,
  markedCheck,
} from "./scan-stop-support.js";

const vitePackage = fileURLToPath(new URL("../", import.meta.url));
const tools = fileURLToPath(new URL("../node_modules/", import.meta.url));

/** A build that fails at once ends under this. The scan gives up after 30 s with no progress. */
const AT_ONCE_MS = 5_000;
const ENTRY = "/@gwenjs/gwen-entry";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

function write(root: string, file: string, lines: readonly string[]): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), `${lines.join("\n")}\n`);
}

function tempRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-scan-stop-")));
  roots.push(root);
  write(root, "package.json", ['{ "private": true, "type": "module" }']);
  return root;
}

const SCENE_IMPORT = 'import { defineScene } from "@gwenjs/core/scene";';
const SCENE = 'export const MenuScene = defineScene("Menu", () => ({}));';
const MENU = "src/scenes/Menu.ts";

/** A temp game with one scene: this package and its dependencies linked. */
function openGame(menu: readonly string[], config = ["export default { modules: [] };"]): string {
  const root = tempRoot();
  const modules = join(root, "node_modules");
  mkdirSync(join(modules, "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit"]) {
    symlinkSync(join(tools, "@gwenjs", name), join(modules, "@gwenjs", name), "dir");
  }
  symlinkSync(vitePackage, join(modules, "@gwenjs", "vite"), "dir");
  symlinkSync(join(tools, "vite"), join(modules, "vite"), "dir");
  write(root, "gwen.config.ts", config);
  write(root, MENU, menu);
  return root;
}

/** A package that needs the `physics2d` core build: a game that does not list it refuses it. */
function addRefused(root: string): void {
  const dir = "node_modules/@gwenjs/physics2d";
  write(root, `${dir}/package.json`, [
    '{ "type": "module", "exports": { ".": "./index.js", "./module": "./index.js" } }',
  ]);
  write(root, `${dir}/index.js`, [
    'import { defineGwenModule } from "@gwenjs/kit/module";',
    "export const useBody = () => 0;",
    'export default defineGwenModule({ meta: { name: "@gwenjs/physics2d", coreBuild: { id: "physics2d" } }, setup() {} });',
  ]);
}

const REFUSED = [
  SCENE_IMPORT,
  'import { useBody } from "@gwenjs/physics2d";',
  "export const body = useBody;",
  SCENE,
];

/** What a build does besides `gwen()`. */
interface Game {
  readonly plugins?: readonly Plugin[];
  readonly input?: string | string[];
}

async function buildGame(root: string, game: Game = {}): Promise<void> {
  await build({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [...gwen(), ...(game.plugins ?? [])],
    build: { write: false, rolldownOptions: { input: game.input ?? ENTRY } },
  });
}

/** One error of a build: its code is `pluginCode` when a plugin threw it. */
interface Failure {
  readonly code: unknown;
  readonly message: string;
  readonly id: unknown;
  readonly line: unknown;
}

function failureOf(error: unknown): Failure {
  if (typeof error !== "object" || error === null) {
    return { code: undefined, message: String(error), id: undefined, line: undefined };
  }
  const loc: unknown = "loc" in error ? error.loc : undefined;
  return {
    code: "pluginCode" in error ? error.pluginCode : "code" in error ? error.code : undefined,
    message: "message" in error ? String(error.message) : "",
    id: "id" in error ? error.id : undefined,
    line: typeof loc === "object" && loc !== null && "line" in loc ? loc.line : undefined,
  };
}

function failuresOf(error: unknown): Failure[] {
  const list: unknown =
    typeof error === "object" && error !== null && "errors" in error ? error.errors : [error];
  return (Array.isArray(list) ? list : [list]).map(failureOf);
}

interface Outcome {
  readonly failures: readonly Failure[];
  readonly ms: number;
}

/** Builds the game and gives back why it failed. A build that passes has no failure. */
async function failedBuild(root: string, game: Game = {}): Promise<Outcome> {
  const start = performance.now();
  try {
    await buildGame(root, game);
  } catch (error) {
    return { failures: failuresOf(error), ms: performance.now() - start };
  }
  return { failures: [], ms: performance.now() - start };
}

/** The build failed at once, with one error that is not the one of a stalled scan. */
function onlyFailure(outcome: Outcome): Failure {
  expect(outcome.failures.map((each) => each.code)).toEqual([expect.any(String)]);
  const failure = outcome.failures[0];
  if (failure === undefined) throw new Error("no failure");
  expect(failure.code).not.toBe("VITE:FEATURE_SCAN_TIMEOUT");
  expect(failure.message).not.toContain("VITE:FEATURE_SCAN_TIMEOUT");
  expect(outcome.ms).toBeLessThan(AT_ONCE_MS);
  return failure;
}

/** A game plugin that throws in one hook, on the module whose id ends with `suffix`. */
function throwing(hook: "load" | "transform", suffix: string): Plugin {
  const boom = (id: string): null => {
    if (id.endsWith(suffix)) throw new Error(`game ${hook} boom`);
    return null;
  };
  if (hook === "load") return { name: "test:boom", load: boom };
  return { name: "test:boom", transform: (_code, id) => boom(id) };
}

/** A game module of a virtual module that fails to load. */
const brokenVirtual: Plugin = {
  name: "test:broken-virtual",
  resolveId: (id) => (id === "virtual:level" ? "\0level" : null),
  load(id) {
    if (id === "\0level") throw new Error("virtual boom");
    return null;
  },
};

/** What the build of the game reads: the flags of `gwen:features` and the code of its chunks. */
interface Built {
  readonly flags: readonly (readonly [string, boolean])[];
  readonly code: string;
}

function hasFlags(api: unknown): api is { flags(): ReadonlyMap<string, boolean> } {
  return (
    typeof api === "object" && api !== null && "flags" in api && typeof api.flags === "function"
  );
}

/**
 * The plugins of a game that passes with what the scan cannot see end well: an external import,
 * one a later plugin resolves (slowly), a missing package the game's `onwarn` accepts.
 */
function passingGame(): { plugins: Plugin[]; built(): Built } {
  const plugins = gwen();
  const api: unknown = plugins.find((plugin) => plugin.name === "gwen:features")?.api;
  if (!hasFlags(api)) throw new Error("no gwen:features api");
  let code = "";
  const later: Plugin = {
    name: "test:later",
    async resolveId(id) {
      if (id !== "./generated.js") return null;
      // Its importer is loaded long before its imports are resolved.
      await new Promise((done) => setTimeout(done, 200));
      return "\0generated";
    },
    load: (id) => (id === "\0generated" ? 'console.log("generated");' : null),
    generateBundle(_options, bundle) {
      code = Object.values(bundle)
        .map((item) => (item.type === "chunk" ? item.code : ""))
        .sort()
        .join("\n")
        // Vite draws a new marker for each build.
        .replace(/__VITE_PRELOAD__[0-9a-f]+/g, "__VITE_PRELOAD__");
    },
  };
  return {
    plugins: [...plugins, later],
    built: () => ({ flags: [...api.flags()].sort(), code }),
  };
}

const PASSING = [
  SCENE_IMPORT,
  'import "ext-x";',
  'import "./generated.js";',
  'import "missing-pkg";',
  'import "../legacy.cjs";',
  'export const MenuScene = defineScene("Menu", () => {',
  '  import("../lazy").catch(() => {});',
  "  return {};",
  "});",
];

function addPassingFiles(root: string): void {
  write(root, "src/legacy.cjs", ['try { require("./missing.js"); } catch {}']);
  write(root, "src/lazy.ts", ['console.log("lazy");']);
}

function watchedConfig(root: string, plugins: Plugin[], watch: boolean): InlineConfig {
  return {
    configFile: false,
    root,
    logLevel: "silent",
    plugins,
    build: {
      write: false,
      watch: watch ? {} : null,
      rolldownOptions: {
        input: ENTRY,
        external: ["ext-x"],
        onwarn() {},
      },
    },
  };
}

/** The errors of each build of a watcher, one list for each, in order. */
function cycles(watcher: unknown): () => Promise<Failure[]> {
  if (typeof watcher !== "object" || watcher === null || !("on" in watcher)) {
    throw new Error("not a watcher");
  }
  const done: Failure[][] = [];
  const asked: ((failures: Failure[]) => void)[] = [];
  let failures: Failure[] = [];
  const listen = watcher.on;
  if (typeof listen !== "function") throw new Error("not a watcher");
  listen.call(watcher, "event", (event: { code: string; error?: unknown }) => {
    if (event.code === "ERROR") failures.push(...failuresOf(event.error));
    if (event.code !== "END") return;
    const next = asked.shift();
    if (next === undefined) done.push(failures);
    else next(failures);
    failures = [];
  });
  return () => {
    const first = done.shift();
    if (first !== undefined) return Promise.resolve(first);
    return new Promise((resolve) => asked.push(resolve));
  };
}

async function close(watcher: unknown): Promise<void> {
  if (typeof watcher !== "object" || watcher === null || !("close" in watcher)) return;
  if (typeof watcher.close === "function") await watcher.close();
}

/** A module that reads a flag the scan decides. */
const FLAGS = [
  'const SCENES = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;',
  "export const report = () => ({ SCENES });",
];

const delay = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** The code of the chunks of a build. */
function chunksOf(result: unknown): string {
  const groups: unknown[] = Array.isArray(result) ? result : [result];
  const code: string[] = [];
  for (const group of groups) {
    if (typeof group !== "object" || group === null || !("output" in group)) continue;
    const items: unknown[] = Array.isArray(group.output) ? group.output : [];
    for (const item of items) {
      if (typeof item !== "object" || item === null || !("code" in item)) continue;
      code.push(String(item.code));
    }
  }
  return code.join("\n");
}

/** Under the 60 s of a test: a wait that hangs says its name first. */
const LATE_CHECK_MS = 50_000;

/**
 * A check of the plugin that ends late, in watch mode then in one build. `first` says who asks first
 * for the import the check waits on.
 */
async function lateCheck(first: Caller, limit: Deadline): Promise<void> {
  const second: Caller = first === "check" ? "bundler" : "check";
  let repaired = false;
  let asked = 0;
  const watched = forcedOrder(first);
  const stale = gate();
  const waiting = gate();
  const released = gate();
  const slow = gate();
  // The real clock, which says when a module begins to wait: the scan arms its timer then.
  const plugin = gwenFeaturesPlugin(() => undefined, {
    limit: 10_000,
    clock: {
      ...realClock,
      set(fn, ms) {
        if (repaired) waiting.open();
        return realClock.set(fn, ms);
      },
    },
  });
  const root = tempRoot();
  write(root, "main.js", [
    'import "./game.js";',
    'import "./other.js";',
    'export { report } from "./flags.js";',
  ]);
  write(root, "game.js", ['import "./missing.js";']);
  write(root, "other.js", ['import "./gone.js";', 'import "./missing.js";']);
  write(root, "flags.js", FLAGS);
  const resolver: Plugin = {
    name: "test:late-answer",
    async resolveId(id, importer, options) {
      if (id === "./missing.js") {
        if (!repaired) return null;
        // `other.js` is parsed after `slow` only: the next build still waits for it.
        if (importer === join(root, "other.js")) await slow.opened;
        return "\0found";
      }
      if (id !== "./gone.js") return null;
      if (options.custom?.check === true) watched.check();
      else await watched.bundler();
      asked += 1;
      // The first call is the one of the bundler. The second is the check of the failed
      // module: it answers during the next build, that the import is not found.
      if (asked !== 2) return "\0found";
      await stale.opened;
      return null;
    },
    load: (id) => (id === "\0found" ? "export {};" : null),
  };
  let code = "";
  const after: Plugin = {
    name: "test:after",
    transform: {
      order: "post",
      handler(_code, id) {
        if (repaired && id === join(root, "flags.js")) released.open();
        return null;
      },
    },
    generateBundle(_options, bundle) {
      code = chunksOf({ output: Object.values(bundle) });
    },
  };
  const entry = join(root, "main.js");
  const watcher: unknown = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [markedCheck(plugin, "./gone.js", watched), resolver, after],
    build: {
      write: false,
      minify: false,
      watch: {},
      lib: { entry, formats: ["es"], fileName: "out" },
    },
  });
  try {
    const nextBuild = cycles(watcher);
    const broken = await limit.wait("first build", nextBuild());
    expect([...new Set(broken.map((each) => each.code))]).toEqual(["UNRESOLVED_IMPORT"]);
    expect(watched.order.slice(0, 2)).toEqual([first, second]);
    repaired = true;
    write(root, "main.js", [
      'import "./game.js";',
      'import "./other.js";',
      'export { report } from "./flags.js";',
      "// repaired",
    ]);
    await limit.wait("module that waits for the flag", waiting.opened);
    stale.open();
    // A stop would let the module that reads a flag go at once.
    await Promise.race([released.opened, delay(500)]);
    slow.open();
    expect(await limit.wait("second build", nextBuild())).toEqual([]);
    expect(code).not.toContain("__GWEN_SCENES__");
  } finally {
    watched.open();
    stale.open();
    slow.open();
    await close(watcher);
  }

  // The same in one build: the module is parsed while its check waits for an answer.
  let calls = 0;
  const lone = forcedOrder(first);
  const checking = gate();
  const parsed = gate();
  const reached = gate();
  const done = gate();
  const once = tempRoot();
  write(once, "main.js", [
    'import "./other.js";',
    'import "virtual:held";',
    'export { report } from "./flags.js";',
  ]);
  write(once, "other.js", ['import "./answered.js";']);
  write(once, "flags.js", FLAGS);
  const answersOnce: Plugin = {
    name: "test:answers-once",
    async resolveId(id, _importer, options) {
      if (id === "virtual:held") return "\0held";
      if (id !== "./answered.js") return null;
      if (options.custom?.check === true) lone.check();
      else await lone.bundler();
      calls += 1;
      if (calls === 1) {
        // The bundler: it answers once the check asks, so the module is not parsed yet.
        await Promise.race([checking.opened, delay(2_000)]);
        return "\0found";
      }
      if (calls > 2) return "\0found";
      checking.open();
      await parsed.opened;
      return null;
    },
    async load(id) {
      if (id === "\0found") return "export {};";
      if (id !== "\0held") return null;
      await done.opened;
      return "export {};";
    },
    moduleParsed(info) {
      if (info.id === join(once, "other.js")) parsed.open();
    },
    transform: {
      order: "post",
      handler(_code, id) {
        if (id === join(once, "flags.js")) reached.open();
        return null;
      },
    },
  };
  const single = build({
    root: once,
    configFile: false,
    logLevel: "silent",
    plugins: [markedCheck(gwenFeaturesPlugin(), "./answered.js", lone), answersOnce],
    build: {
      write: false,
      minify: false,
      lib: { entry: join(once, "main.js"), formats: ["es"], fileName: "out" },
    },
  });
  // A wait that fails leaves the build: its own failure is not one more error.
  single.catch(() => {});
  try {
    await limit.wait("parsed", parsed.opened);
    await Promise.race([reached.opened, delay(500)]);
    done.open();
    const whole = chunksOf(await limit.wait("single build", single));
    // The check did ask: without it this case shows nothing.
    expect(lone.order.slice(0, 2)).toEqual([first, second]);
    expect(whole).not.toContain("__GWEN_SCENES__");
  } finally {
    lone.open();
    checking.open();
    parsed.open();
    done.open();
    await limit.wait("single build", single).catch(() => {});
  }
}

describe("gwen:features — a failed module stops the scan", { timeout: 60_000 }, () => {
  it("a refused package in a scene fails the build at once", async () => {
    const root = openGame(REFUSED);
    addRefused(root);
    const failure = onlyFailure(await failedBuild(root));
    expect(failure.message).toContain("VITE:VARIANT_REQUIRED");
    expect([failure.id, failure.line]).toEqual([join(root, MENU), 2]);
  });

  it("a kit transform that throws fails the build at once", async () => {
    const root = openGame(
      [SCENE_IMPORT, SCENE],
      ['import boom from "./boom";', "export default { modules: [boom] };"],
    );
    write(root, "boom.ts", [
      'import { defineGwenModule } from "@gwenjs/kit/module";',
      "export default defineGwenModule({",
      '  meta: { name: "@example/boom" },',
      "  setup(_options, kit) {",
      "    kit.addSourceTransform({",
      '      name: "boom:scene",',
      "      run(_program, ctx) {",
      '        if (ctx.id.endsWith("Menu.ts")) throw new Error("kit boom");',
      "        return [];",
      "      },",
      "    });",
      "  },",
      "});",
    ]);
    const failure = onlyFailure(await failedBuild(root));
    expect(failure.message).toContain("VITE:TRANSFORM_UNIT_FAILED");
    expect(failure.message).toContain(`Transform "boom:scene" failed on ${join(root, MENU)}.`);
  });

  it("a game plugin that throws in load or transform fails the build at once", async () => {
    for (const hook of ["load", "transform"] as const) {
      const root = openGame([SCENE_IMPORT, SCENE]);
      const failure = onlyFailure(
        await failedBuild(root, { plugins: [throwing(hook, "Menu.ts")] }),
      );
      expect(failure.message).toContain(`game ${hook} boom`);
    }
    // Imported by a module that reads a flag itself, and so waits before it is parsed.
    const reader = openGame([
      SCENE_IMPORT,
      'import { level } from "../level";',
      'export const stacked = typeof __GWEN_SCENE_STACK__ !== "undefined" ? __GWEN_SCENE_STACK__ : level;',
      SCENE,
    ]);
    write(reader, "src/level.ts", ["export const level = 1;"]);
    const held = onlyFailure(
      await failedBuild(reader, { plugins: [throwing("load", "level.ts")] }),
    );
    expect(held.message).toContain("game load boom");
    // A virtual module of the game: it has no file and its id starts with `\0`.
    const root = openGame([SCENE_IMPORT, 'import "virtual:level";', SCENE]);
    const failure = onlyFailure(await failedBuild(root, { plugins: [brokenVirtual] }));
    expect(failure.message).toContain("virtual boom");
    // Reached by a `require` of a CommonJS module only: a file, then the `require` export of a
    // package. The top-level `return` parses as CommonJS only.
    for (const [source, file] of [
      ["./dep.cjs", "src/dep.cjs"],
      ["dual", "node_modules/dual/required.cjs"],
    ] as const) {
      const common = openGame([SCENE_IMPORT, 'import "../legacy.cjs";', SCENE]);
      write(common, "src/legacy.cjs", ["if (globalThis.off) return;", `require("${source}");`]);
      write(common, "node_modules/dual/package.json", [
        '{ "exports": { ".": { "require": "./required.cjs", "default": "./imported.js" } } }',
      ]);
      write(common, "node_modules/dual/imported.js", ["export default 1;"]);
      write(common, file, ["module.exports = 1;"]);
      const game = { plugins: [throwing("load", file.slice(file.lastIndexOf("/") + 1))] };
      const required = onlyFailure(await failedBuild(common, game));
      expect(required.message).toContain("game load boom");
    }
  });

  it("an import that does not exist fails the build at once", async () => {
    const root = openGame([SCENE_IMPORT, 'import "./missing.js";', SCENE]);
    const failure = onlyFailure(await failedBuild(root));
    expect(failure.code).toBe("UNRESOLVED_IMPORT");
    expect(failure.message).toContain("./missing.js");
    expect(failure.message).toContain(MENU);
    // The same in one of two entries: no parsed module imports an entry, and the other one reads
    // a flag. It waits with no build of the engine packages: this case is red on a base with none.
    write(root, "src/main.ts", ['import "./missing.js";']);
    write(root, "src/other.ts", [
      'console.log(typeof __GWEN_SCENE_STACK__ !== "undefined" ? __GWEN_SCENE_STACK__ : true);',
    ]);
    const input = [join(root, "src/main.ts"), join(root, "src/other.ts")];
    const entry = onlyFailure(await failedBuild(root, { input }));
    expect(entry.code).toBe("UNRESOLVED_IMPORT");
    expect(entry.message).toContain("src/main.ts");
  });

  it("a repaired file builds under watch and on the dev server with the same flags", async () => {
    const clean = openGame(PASSING);
    addPassingFiles(clean);
    const first = passingGame();
    await build(watchedConfig(clean, first.plugins, false));
    const expected = first.built();
    expect(expected.flags.length).toBeGreaterThan(0);
    // Every module that read a flag got its value: the scan was not stopped.
    expect(expected.code).not.toMatch(/__GWEN_[A-Z0-9_]+__/);

    const root = openGame([SCENE_IMPORT, 'import "./missing.js";', SCENE]);
    addPassingFiles(root);
    const second = passingGame();
    const watcher: unknown = await build(watchedConfig(root, second.plugins, true));
    try {
      const nextBuild = cycles(watcher);
      const broken = await nextBuild();
      expect(broken.map((each) => each.code)).toEqual(["UNRESOLVED_IMPORT"]);
      write(root, MENU, PASSING);
      expect(await nextBuild()).toEqual([]);
      expect(second.built()).toEqual(expected);
    } finally {
      await close(watcher);
    }

    const game = openGame(REFUSED);
    addRefused(game);
    const server = await createServer({
      root: game,
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen(), withoutPrebundle()],
    });
    try {
      const request = (): Promise<string> =>
        server.environments.client.transformRequest(`/${MENU}`).then(
          () => "served",
          (error: unknown) => failureOf(error).message,
        );
      expect(await request()).toContain("@gwenjs/physics2d");
      write(game, MENU, [SCENE_IMPORT, SCENE]);
      await expect.poll(request, { timeout: 10_000 }).toBe("served");
    } finally {
      await server.close();
    }
  });

  it("a check that ends late stops no scan", async () => {
    let repaired = false;
    let asked = 0;
    const stale = gate();
    const waiting = gate();
    const released = gate();
    const slow = gate();
    // The real clock, which says when a module begins to wait: the scan arms its timer then.
    const plugin = gwenFeaturesPlugin(() => undefined, {
      limit: 10_000,
      clock: {
        ...realClock,
        set(fn, ms) {
          if (repaired) waiting.open();
          return realClock.set(fn, ms);
        },
      },
    });
    const root = tempRoot();
    write(root, "main.js", [
      'import "./game.js";',
      'import "./other.js";',
      'export { report } from "./flags.js";',
    ]);
    write(root, "game.js", ['import "./missing.js";']);
    write(root, "other.js", ['import "./gone.js";', 'import "./missing.js";']);
    write(root, "flags.js", FLAGS);
    const resolver: Plugin = {
      name: "test:late-answer",
      async resolveId(id, importer) {
        if (id === "./missing.js") {
          if (!repaired) return null;
          // `other.js` is parsed after `slow` only: the next build still waits for it.
          if (importer === join(root, "other.js")) await slow.opened;
          return "\0found";
        }
        if (id !== "./gone.js") return null;
        asked += 1;
        // The first call is the one of the bundler. The second is the check of the failed
        // module: it answers during the next build, that the import is not found.
        if (asked !== 2) return "\0found";
        await stale.opened;
        return null;
      },
      load: (id) => (id === "\0found" ? "export {};" : null),
    };
    let code = "";
    const after: Plugin = {
      name: "test:after",
      transform: {
        order: "post",
        handler(_code, id) {
          if (repaired && id === join(root, "flags.js")) released.open();
          return null;
        },
      },
      generateBundle(_options, bundle) {
        code = chunksOf({ output: Object.values(bundle) });
      },
    };
    const entry = join(root, "main.js");
    const watcher: unknown = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin, resolver, after],
      build: {
        write: false,
        minify: false,
        watch: {},
        lib: { entry, formats: ["es"], fileName: "out" },
      },
    });
    try {
      const nextBuild = cycles(watcher);
      const broken = await nextBuild();
      expect([...new Set(broken.map((each) => each.code))]).toEqual(["UNRESOLVED_IMPORT"]);
      repaired = true;
      write(root, "main.js", [
        'import "./game.js";',
        'import "./other.js";',
        'export { report } from "./flags.js";',
        "// repaired",
      ]);
      await waiting.opened;
      stale.open();
      // A stop would let the module that reads a flag go at once.
      await Promise.race([released.opened, delay(500)]);
      slow.open();
      expect(await nextBuild()).toEqual([]);
      expect(code).not.toContain("__GWEN_SCENES__");
    } finally {
      stale.open();
      slow.open();
      await close(watcher);
    }

    // The same in one build: the module is parsed while its check waits for an answer.
    let calls = 0;
    const checking = gate();
    const parsed = gate();
    const reached = gate();
    const done = gate();
    const once = tempRoot();
    write(once, "main.js", [
      'import "./other.js";',
      'import "virtual:held";',
      'export { report } from "./flags.js";',
    ]);
    write(once, "other.js", ['import "./answered.js";']);
    write(once, "flags.js", FLAGS);
    const answersOnce: Plugin = {
      name: "test:answers-once",
      async resolveId(id) {
        if (id === "virtual:held") return "\0held";
        if (id !== "./answered.js") return null;
        calls += 1;
        if (calls === 1) {
          // The bundler: it answers once the check asks, so the module is not parsed yet.
          await Promise.race([checking.opened, delay(2_000)]);
          return "\0found";
        }
        if (calls > 2) return "\0found";
        checking.open();
        await parsed.opened;
        return null;
      },
      async load(id) {
        if (id === "\0found") return "export {};";
        if (id !== "\0held") return null;
        await done.opened;
        return "export {};";
      },
      moduleParsed(info) {
        if (info.id === join(once, "other.js")) parsed.open();
      },
      transform: {
        order: "post",
        handler(_code, id) {
          if (id === join(once, "flags.js")) reached.open();
          return null;
        },
      },
    };
    const single = build({
      root: once,
      configFile: false,
      logLevel: "silent",
      plugins: [gwenFeaturesPlugin(), answersOnce],
      build: {
        write: false,
        minify: false,
        lib: { entry: join(once, "main.js"), formats: ["es"], fileName: "out" },
      },
    });
    await parsed.opened;
    await Promise.race([reached.opened, delay(500)]);
    done.open();
    const whole = chunksOf(await single);
    // The check did ask: without it this case shows nothing.
    expect(calls).toBeGreaterThan(1);
    expect(whole).not.toContain("__GWEN_SCENES__");
  });

  it("a check that asks first ends late and stops no scan", async () => {
    const limit = deadline(LATE_CHECK_MS);
    try {
      await lateCheck("check", limit);
    } finally {
      limit.end();
    }
  });

  it("a wait that never ends says its name before the limit", async () => {
    const never = gate();
    const limit = deadline(20);
    try {
      await expect(limit.wait("first build", never.opened)).rejects.toThrow("first build");
      // One deadline for the whole test: a later wait has no time of its own.
      await expect(limit.wait("second build", never.opened)).rejects.toThrow("second build");
    } finally {
      limit.end();
      never.open();
    }
  });

  it("a failed module stops the scan of its environment only", async () => {
    let waiting = 0;
    const bothWaiting = gate();
    const aFailed = gate();
    // The scan arms its idle timer when a module begins to wait: once for each environment.
    // This clock never fires: only a stop can let a module of a failed build go.
    const plugin = gwenFeaturesPlugin(() => undefined, {
      limit: 1_000,
      clock: {
        now: () => 0,
        set() {
          waiting += 1;
          if (waiting === 2) bothWaiting.open();
          return {};
        },
        clear() {},
      },
    });
    const root = tempRoot();
    write(root, "main.js", ['import "virtual:held";', 'export { report } from "./flags.js";']);
    write(root, "flags.js", FLAGS);
    const others: Plugin = {
      name: "test:hold-and-fail",
      resolveId: (id) => (id === "virtual:held" ? "\0held" : null),
      async load(id) {
        if (id !== "\0held") return null;
        // In both environments the module that reads a flag waits.
        await bothWaiting.opened;
        if (this.environment.name === "a") throw new Error("held boom");
        await aFailed.opened;
        return "export {};";
      },
    };
    const environment = (name: string) => ({
      consumer: "client" as const,
      build: {
        write: false,
        minify: false,
        lib: { entry: join(root, "main.js"), formats: ["es" as const], fileName: name },
      },
    });
    const builder = await createBuilder({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin, others],
      environments: { a: environment("a"), b: environment("b") },
    });
    const codeOf = async (name: "a" | "b"): Promise<string> => {
      const target = builder.environments[name];
      if (target === undefined) throw new Error(`no environment ${name}`);
      const result = await builder.build(target);
      const code: string[] = [];
      for (const group of Array.isArray(result) ? result : [result]) {
        if (!("output" in group)) continue;
        for (const item of group.output) if (item.type === "chunk") code.push(item.code);
      }
      return code.join("\n");
    };
    const a = codeOf("a").then(
      () => "passed",
      (error: unknown) => failuresOf(error)[0]?.message ?? "",
    );
    const b = codeOf("b");
    let guard: ReturnType<typeof setTimeout> | undefined;
    const hung = new Promise<string>((resolve) => {
      guard = setTimeout(() => resolve("still building"), AT_ONCE_MS);
    });
    try {
      expect(await Promise.race([a, hung])).toContain("held boom");
    } finally {
      clearTimeout(guard);
      plugin.api?.stopScan("a");
      aFailed.open();
    }
    const code = await b;
    expect(plugin.api?.flags("b").get("scenes")).toBe(false);
    expect(code).not.toContain("__GWEN_SCENES__");
    expect(plugin.api?.flags("a").size).toBe(0);
  });
});
