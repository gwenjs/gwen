/**
 * A dev restart that Vite refuses: the old server goes on, on the whole old config (#2139).
 * A real dev server, the public `gwen()` and a real `gwen.config.ts`. A test reads what the server
 * answers, and asks no file before the refusal: the server would keep its answer.
 */

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createLogger, type PluginOption, type ServerOptions, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gwen } from "../src/index.js";
import type { GwenTransformPipelineApi } from "../src/pipeline/transform-pipeline.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";
import { KIT_MODULE_IMPORT } from "./kit-module-url.js";

const TIMEOUT = 60_000;
const WAIT = { timeout: 30_000, interval: 20 };
const ENTRY_ID = "\0/@gwenjs/gwen-entry";
const LOCAL_PLUGINS_ID = "\0virtual:gwen/local-plugins";
/** An environment runs `buildStart` when it is first asked, not only `client`. */
const LATE: ServerOptions = { perEnvironmentStartEndDuringDev: true };

const roots: string[] = [];
const servers: ViteDevServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** One config per name: all it brings carries that name. */
function config(
  name: string,
  more: { top?: string; module?: string; setup?: string; vite?: string } = {},
): string {
  return `${KIT_MODULE_IMPORT}export default {
  globalCss: ["./src/${name}.css"],
  localPluginsDir: "local-${name}",
  modules: [defineGwenModule({
    meta: { name: "m-${name}" },
    implements: { visual: "/src/${name}-visual.ts" },
    setup(options, kit) {
      kit.addPlugin({ src: "./src/${name}-plugin.ts", name: "p-${name}" });
      kit.addAutoImports([{ name: "use${name}", from: "/src/${name}-auto.ts" }]);
      kit.addSourceTransform({ name: "probe:${name}", run: () => [{ kind: "insert", at: 0, text: "/*ran-${name}*/" }] });
      ${more.setup ?? ""}
    },
    ${more.module ?? ""}
  })],
  ${more.top ?? ""}
  vite: { define: { __D__: '"${name}"' }, ${more.vite ?? ""} },
};
`;
}

/** A Vite plugin of the config that throws in `hook`. */
const throwing = (hook: string): string =>
  `plugins: [{ name: "x", ${hook}() { throw new Error("late-${hook}"); } }]`;

/** A Vite plugin of the config that asks the server for `ask` before the server is ready. */
const early = (ask: string): string =>
  `plugins: [{ name: "early", async configureServer(server) { await server.${ask}; } }]`;
const ASKS_EARLY = early('pluginContainer.resolveId("/src/main.ts")');
const TRANSFORMS_EARLY = early('transformRequest("/src/autos.ts")');

/**
 * A feature of the module: a file that imports `play` uses it. The rule names the address the dev
 * server gives `pkg`: the features are read after Vite rewrote the import.
 */
const FEATURE = `features: [{ name: "feat", flag: "__GWEN_FEAT__", uses: [{ import: "play", from: "/node_modules/pkg/index.js" }] }],`;

function writeConfig(root: string, text: string): void {
  writeFileSync(join(root, "gwen.config.ts"), text);
}

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** A game folder on the `old` config, with the files of the three configs. */
function game(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-dev-restart-")));
  roots.push(root);
  for (const name of ["old", "bad", "good"]) {
    write(root, `src/${name}.css`, "");
    write(root, `src/${name}-visual.ts`, "export const v = 1;\n");
    write(root, `src/${name}-plugin.ts`, 'export default () => ({ name: "p" });\n');
    write(root, `src/${name}-auto.ts`, `export const use${name} = 1;\n`);
    write(root, `local-${name}/p.ts`, 'export default () => ({ name: "p" });\n');
  }
  // Only the good config scans this call: `wasm-modules.d.ts` then names it.
  write(root, "local-good/ai.ts", "export interface Ai { tick(): void }\n");
  write(
    root,
    "local-good/wasm.ts",
    'import type { Ai } from "./ai";\nexport default (engine) => engine.loadWasmModule<Ai>({ name: "ai-good", url: "/a.wasm" });\n',
  );
  write(root, "node_modules/pkg/package.json", '{ "name": "pkg", "type": "module" }\n');
  write(root, "node_modules/pkg/index.js", "export const play = 1;\n");
  write(root, "src/main.ts", "export const a = 1;\n");
  write(root, "src/autos.ts", "export const a = () => [useold, usebad, usegood];\n");
  writeConfig(root, config("old"));
  return root;
}

async function open(
  root: string,
  plugins: PluginOption,
  options: ServerOptions = {},
): Promise<{ server: ViteDevServer; logs: string[] }> {
  const logs: string[] = [];
  const logger = createLogger("silent");
  logger.error = (message) => {
    logs.push(message);
  };
  const server = await createServer({
    configFile: false,
    root,
    customLogger: logger,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    plugins: [plugins, withoutPrebundle()],
    server: { middlewareMode: true, hmr: false, watch: null, fs: { strict: false }, ...options },
  });
  servers.push(server);
  return { server, logs };
}

/** A dev server on the old config, then one restart on `bad`, which Vite refuses for `cause`. */
async function refused(
  bad: string,
  cause: string,
  options: { server?: ServerOptions; listRoot?: boolean; old?: string } = {},
) {
  const root = game();
  if (options.old !== undefined) writeConfig(root, options.old);
  const plugins = gwen(options.listRoot === false ? {} : { root });
  const { server, logs } = await open(root, plugins, options.server);
  writeConfig(root, bad);
  await server.restart();
  expect(logs.join("\n")).toContain(cause);
  expect(logs).toContain("server restart failed");
  return { root, plugins, server, logs };
}

function textOf(result: unknown): string {
  if (typeof result === "string") return result;
  if (typeof result !== "object" || result === null) return "";
  return "code" in result && typeof result.code === "string" ? result.code : "";
}

const marks = (text: string, pattern: RegExp): string[] => [...new Set(text.match(pattern) ?? [])];

/** The served text of a file of the game, or why it is not served. */
async function served(server: ViteDevServer, file: string, environment = "client") {
  const path = join(server.config.root, file);
  return Promise.resolve(server.environments[environment]?.transformRequest(path)).then(
    (result) => ({ code: textOf(result), error: "" }),
    (error: unknown) => ({ code: "", error: String(error) }),
  );
}

/** The source transforms that ran on a served file. */
async function ran(server: ViteDevServer, environment = "client"): Promise<string[]> {
  const { code, error } = await served(server, "src/main.ts", environment);
  return error === "" ? marks(code, /ran-(?:old|bad|good)/g) : [error];
}

async function css(server: ViteDevServer): Promise<string[]> {
  const entry = textOf(await server.pluginContainer.load(ENTRY_ID));
  return marks(entry, /(?:old|bad|good)\.css/g);
}

/** What the server answers, one value per thing a config brings. */
async function answers(server: ViteDevServer) {
  const entry = textOf(await server.pluginContainer.load(ENTRY_ID));
  const main = join(server.config.root, "src/main.ts");
  const contract = await server.pluginContainer.resolveId("#gwen/visual", main);
  const locals = textOf(await server.pluginContainer.load(LOCAL_PLUGINS_ID));
  return {
    css: await css(server),
    plugin: marks(entry, /(?:old|bad|good)-plugin/g),
    contract: basename(contract?.id ?? ""),
    define: server.config.define?.["__D__"],
    autoImports: marks((await served(server, "src/autos.ts")).code, /(?:old|bad|good)-auto/g),
    localPlugins: marks(locals, /local-(?:old|bad|good)/g),
    transform: await ran(server),
  };
}

const answersOf = (name: string) => ({
  css: [`${name}.css`],
  plugin: [`${name}-plugin`],
  contract: `${name}-visual.ts`,
  define: `"${name}"`,
  autoImports: [`${name}-auto`],
  localPlugins: [`local-${name}`],
  transform: [`ran-${name}`],
});

/** The auto-imports the files of `.gwen/types` name. */
function typed(root: string): string[] {
  const dir = join(root, ".gwen/types");
  const text = readdirSync(dir).map((file) => readFileSync(join(dir, file), "utf8"));
  return marks(text.join("\n"), /(?:old|bad|good)-auto/g);
}

/** `register()` on the pipeline: the message of its refusal, or "accepted". */
function lateRegister(plugins: ReturnType<typeof gwen>): string {
  const api: GwenTransformPipelineApi | undefined = plugins.find(
    (plugin) => plugin.name === "gwen:transform-pipeline",
  )?.api;
  try {
    api?.register({ name: "gwen:test-late", run: () => [] });
    return "accepted";
  } catch (error) {
    return String(error);
  }
}

/** A refused load, then what the old server does: `register()` before `ssr` is first asked. */
async function afterRefusedLoad(bad: string, cause: string) {
  const { plugins, server } = await refused(bad, cause, { server: LATE });
  // Asked first: an environment that starts closes the window a load would have left open.
  const register = lateRegister(plugins);
  return { register, client: await answers(server), ssr: await ran(server, "ssr") };
}

const KEPT_AFTER_REFUSED_LOAD = {
  client: answersOf("old"),
  ssr: ["ran-old"],
  register: expect.stringContaining("register() was called after buildStart."),
};

/**
 * Saves `file` until the watcher reports it. Before the watch is live the system can lose a save,
 * and Chokidar drops a change of a file that follows the one it reported by less than 50 ms.
 */
async function saved(
  server: ViteDevServer,
  file: string,
  text: (save: number) => string,
): Promise<void> {
  const seen: string[] = [];
  const see = (reported: string): void => {
    seen.push(reported);
  };
  server.watcher.on("add", see).on("change", see);
  let saves = 0;
  await vi.waitFor(
    () => {
      if (!seen.includes(file)) writeFileSync(file, text((saves += 1)));
      expect(seen).toContain(file);
    },
    { ...WAIT, interval: 100 },
  );
  server.watcher.off("add", see).off("change", see);
}

describe("a refused dev restart keeps the old config", { timeout: TIMEOUT }, () => {
  it("wrong folder keeps old", async () => {
    const bad = config("bad", { vite: 'plugins: [{ name: "x" }]' });

    const { server } = await refused(bad, "VITE:PROJECT_ROOT_MISMATCH", { listRoot: false });

    expect(await answers(server)).toEqual(answersOf("old"));
  });

  it("setup throw keeps old", async () => {
    const bad = config("bad", { setup: 'throw new Error("boom");' });

    expect(await afterRefusedLoad(bad, "boom")).toEqual(KEPT_AFTER_REFUSED_LOAD);
  });

  it("extender throw keeps old", async () => {
    const setup = 'kit.extendViteConfig(() => { throw new Error("late-extender"); });';

    const { server } = await refused(config("bad", { setup }), "late-extender");

    expect(await answers(server)).toEqual(answersOf("old"));
  });

  it("config throw keeps old", async () => {
    const bad = config("bad", { vite: throwing("config") });

    const { server } = await refused(bad, "late-config");

    expect(await answers(server)).toEqual(answersOf("old"));
  });

  it("configResolved throw keeps old", async () => {
    const bad = config("bad", { vite: throwing("configResolved") });

    const { server } = await refused(bad, "late-configResolved");

    expect(await answers(server)).toEqual(answersOf("old"));
  });

  it("configureServer throw keeps old", async () => {
    const bad = config("bad", { vite: throwing("configureServer") });

    const { root, server } = await refused(bad, "late-configureServer");

    expect({ ...(await answers(server)), types: typed(root) }).toEqual({
      ...answersOf("old"),
      types: ["old-auto"],
    });
  });

  it("configureServer throw after an early ask keeps old", async () => {
    // The plugin that asks early makes the refused server run `buildStart` before the other throws.
    const bad = config("bad", {
      vite: `plugins: [{ name: "early", async configureServer(server) { await server.pluginContainer.resolveId("/src/main.ts"); } }, { name: "x", configureServer() { throw new Error("late-server"); } }]`,
    });

    const { root, server } = await refused(bad, "late-server");

    expect({ ...(await answers(server)), types: typed(root) }).toEqual({
      ...answersOf("old"),
      types: ["old-auto"],
    });
  });

  it("refused redirect list stays out", async () => {
    const old = config("old", { setup: 'kit.addAutoImports([{ name: "usePlay", from: "pkg" }]);' });
    // The refused config drops `pkg`.
    const bad = config("bad", { vite: throwing("configResolved") });

    const { server } = await refused(bad, "late-configResolved", { old });
    // A chunk of the dependency optimizer: its cache is outside the game, where `pkg` is not found.
    const chunk = join(server.config.cacheDir, "chunk.js");
    write(server.config.cacheDir, "chunk.js", 'import "pkg";\n');
    const found = await server.pluginContainer.resolveId("pkg", chunk);

    expect(found?.id ?? "").toContain("node_modules/pkg/index.js");
  });

  it("invalid config keeps old", async () => {
    const bad = config("bad", { top: "engine: { maxEntities: 0 }," });

    expect(await afterRefusedLoad(bad, "Invalid gwen.config")).toEqual(KEPT_AFTER_REFUSED_LOAD);
  });

  it("good save after one refusal", async () => {
    const bad = config("bad", { vite: throwing("configResolved") });
    const { root, server } = await refused(bad, "late-configResolved");
    const kept = await answers(server);

    // A plugin of the good config has a file transformed early: that answer is not kept.
    writeConfig(root, config("good", { vite: TRANSFORMS_EARLY }));
    await server.restart();
    // Written by `buildStart`, which reads the folders of the config that runs then.
    const wasm = readFileSync(join(root, ".gwen/types/wasm-modules.d.ts"), "utf8");

    expect({ kept, saved: await answers(server), wasm: wasm.includes('"ai-good"') }).toEqual({
      kept: answersOf("old"),
      saved: answersOf("good"),
      wasm: true,
    });
  });

  it("good save after two refusals", async () => {
    const bad = config("bad", { vite: throwing("configResolved") });
    const { root, server } = await refused(bad, "late-configResolved");
    await server.restart();
    const kept = await answers(server);

    // A plugin of the good config asks a file early: its types and transforms are still the good ones.
    writeConfig(root, config("good", { vite: ASKS_EARLY }));
    await server.restart();
    const wasm = readFileSync(join(root, ".gwen/types/wasm-modules.d.ts"), "utf8");

    expect({
      kept,
      saved: await answers(server),
      types: typed(root),
      wasm: wasm.includes('"ai-good"'),
    }).toEqual({
      kept: answersOf("old"),
      saved: answersOf("good"),
      types: ["good-auto"],
      wasm: true,
    });
  });

  it("refused base and cache folder stay out", async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "gwen-dev-restart-cache-")));
    roots.push(outside);
    const cached = (name: string, vite = ""): string =>
      config(name, {
        top: "features: { feat: false },",
        module: FEATURE,
        setup: 'kit.addAutoImports([{ name: "usePlay", from: "pkg" }]);',
        vite: `cacheDir: ${JSON.stringify(join(outside, name))}, ${vite}`,
      });
    // A chunk of the dependency optimizer of the old server: package code, outside the game.
    const chunk = join(outside, "old", "chunk.js");
    write(outside, "old/chunk.js", 'import { play } from "pkg";\nplay();\n');
    const bad = cached("bad", `base: "/sub/", ${throwing("configResolved")}`);

    const { server } = await refused(bad, "late-configResolved", { old: cached("old") });
    const first = textOf(await server.pluginContainer.load("\0virtual:gwen/hmr-first"));
    const found = await server.pluginContainer.resolveId("pkg", chunk);
    const transformed = await server.transformRequest(`/@fs${chunk}`).then(
      () => "",
      (error: unknown) => String(error),
    );

    expect({
      base: first.includes('watchFileReads(import.meta.hot, "/")'),
      // Found from the game: the chunk folder holds no `node_modules`.
      redirected: found?.id.includes("node_modules/pkg") ?? false,
      // The rules of the module are not read in a chunk of the running optimizer.
      transformed,
    }).toEqual({ base: true, redirected: true, transformed: "" });
  });

  it("watched save refused then repaired", async () => {
    const root = game();
    const { server, logs } = await open(root, gwen(), { watch: {} });
    await saved(server, join(root, "probe.txt"), (save) => "x".repeat(save));

    writeConfig(root, config("bad", { vite: 'plugins: [{ name: "x" }]' }));
    await vi.waitFor(() => expect(logs).toContain("server restart failed"), WAIT);
    expect(logs.join("\n")).toContain("VITE:PROJECT_ROOT_MISMATCH");
    expect(await css(server)).toEqual(["old.css"]);

    // The repair follows the refusal at once: the watcher may not report its first save.
    await saved(server, join(root, "gwen.config.ts"), () => config("good"));
    await vi.waitFor(async () => expect(await css(server)).toEqual(["good.css"]), WAIT);
  });
});
