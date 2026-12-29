/**
 * The Vite plugins of a project (`vite.plugins` of `gwen.config.ts`, `kit.addVitePlugin()`,
 * `kit.extendViteConfig()`) run in a real build and a real dev server of a game folder.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createLogger,
  preview,
  type ConfigEnv,
  type Logger,
  type Plugin,
  type PluginOption,
  type ViteDevServer,
} from "vite";
import { afterEach, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";
import { KIT_MODULE_IMPORT } from "./kit-module-url.js";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const TIMEOUT = 60_000;
/** The page of a game. `gwen()` adds its engine entry, so a build keeps `@gwenjs/*` external. */
const PAGE =
  '<!doctype html><html><body><script type="module" src="/main.ts"></script></body></html>';
const BUILD_HOOKS = [
  "config",
  "configResolved",
  "generateBundle",
  "resolveId",
  "transform",
  "transformIndexHtml",
];

const roots: string[] = [];
const servers: ViteDevServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(root: string, file: string, text: string): void {
  const full = join(root, file);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

/**
 * The probe file of a game. Each `probe()` call is one plugin instance with its own number: the
 * hooks it runs go to `hooks.log` as `<tag> <number> <hook>`, and `transform` signs the code.
 */
function probeSource(root: string): string {
  return `import { appendFileSync } from "node:fs";
import { basename } from "node:path";

const LOG = ${JSON.stringify(join(root, "hooks.log"))};

export function note(line) {
  appendFileSync(LOG, line + "\\n");
}

export function probe(tag, extra = {}) {
  const number = (globalThis.gwenProbes = (globalThis.gwenProbes ?? 0) + 1);
  const ran = (hook) => note(tag + " " + number + " " + hook);
  return {
    name: "probe-" + tag,
    config() { ran("config"); },
    configResolved() { ran("configResolved"); },
    configureServer() { ran("configureServer"); },
    resolveId() { ran("resolveId"); },
    transform(code, id) {
      if (!/\\.[jt]s$/.test(id)) return null;
      ran("transform");
      ran("transform:" + basename(id));
      return { code: code + "\\n// ran:" + tag, map: null };
    },
    transformIndexHtml() { ran("transformIndexHtml"); },
    generateBundle() { ran("generateBundle"); },
    hotUpdate() { ran("hotUpdate"); },
    ...extra,
  };
}

export function record(tag, enforce) {
  return {
    name: "record-" + tag,
    enforce,
    transform(code, id) {
      if (id.endsWith("main.ts")) note(JSON.stringify([tag, code]));
    },
  };
}
`;
}

/** A game folder: a page, `main.ts`, the probe file and `files`. */
function game(files: Record<string, string> = {}, prefix = "gwen-project-plugins-"): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  write(root, "probe.mjs", probeSource(root));
  write(root, "index.html", PAGE);
  // Vite resolves a relative import itself: only an unknown id reaches the `resolveId` of a probe.
  write(root, "main.ts", 'import "virtual:end";\nexport const value: number = 1;\n');
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  return root;
}

/** A `gwen.config.ts` with `plugins` as the source of `vite.plugins`. */
function config(plugins: string): string {
  return `import { note, probe, record } from "./probe.mjs";
export default { modules: [], vite: { plugins: ${plugins} } };
`;
}

const PLAIN_CONFIG = "export default { modules: [] };\n";

/** A local module of the game whose `setup` is `body`. */
function localModule(body: string): string {
  return `${KIT_MODULE_IMPORT}import { note, probe } from "../../probe.mjs";
export default defineGwenModule({
  meta: { name: "m" },
  setup(_options, kit) {
    ${body}
  },
});
`;
}

/** The three ways to add a plugin, each with a probe of its own: `game`, `m` and `x`. */
function threeWays(): string {
  return game({
    "gwen.config.ts": config('[probe("game")]'),
    "src/modules/m.ts": localModule(
      `kit.addVitePlugin(probe("m"));
    kit.extendViteConfig(() => ({ plugins: [probe("x")] }));`,
    ),
  });
}

function lines(root: string): string[] {
  const log = join(root, "hooks.log");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8").split("\n").filter(Boolean);
}

function clearLog(root: string): void {
  rmSync(join(root, "hooks.log"), { force: true });
}

/** The hooks the probes of `tag` ran, sorted, without the per-file transform lines. */
function hooksOf(root: string, tag: string): string[] {
  const hooks = lines(root)
    .map((line) => line.split(" "))
    .filter(([owner, , hook]) => owner === tag && hook !== undefined && !hook.includes(":"))
    .map(([, , hook]) => `${hook}`);
  return [...new Set(hooks)].sort();
}

/** The numbers of the probe instances of `tag` that ran a hook. */
function instancesOf(root: string, tag: string): number[] {
  const numbers = lines(root)
    .map((line) => line.split(" "))
    .filter(([owner]) => owner === tag)
    .map(([, number]) => Number(number));
  return [...new Set(numbers)];
}

/** The tags of the probes that transformed `file`, in the order they did. */
function transformOrder(root: string, file: string): string[] {
  return lines(root)
    .map((line) => line.split(" "))
    .filter(([, , hook]) => hook === `transform:${file}`)
    .map(([tag]) => `${tag}`);
}

/** A logger that keeps the warnings of `@gwenjs/vite`. */
function collectingLogger(): { logger: Logger; warnings: string[] } {
  const warnings: string[] = [];
  const logger: Logger = {
    ...createLogger("silent"),
    warn: (message) => {
      if (message.includes("[gwen-vite]")) warnings.push(message);
    },
  };
  return { logger, warnings };
}

/** Resolves `virtual:end` once every probe has been asked. */
const END: Plugin = {
  name: "test:virtual-end",
  enforce: "post",
  resolveId(id) {
    return id === "virtual:end" ? { id, external: true } : null;
  },
};

/** Builds `root` in memory. Returns each output file name with its content. */
async function buildGame(
  root: string,
  plugins: PluginOption[],
  customLogger?: Logger,
): Promise<string[]> {
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    ...(customLogger === undefined ? {} : { customLogger }),
    plugins: [...plugins, END],
    build: { write: false, minify: false, rolldownOptions: { external: [/^@gwenjs\//] } },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((each) => ("output" in each ? each.output : []))
    .map((file) => `${file.fileName}\n${file.type === "chunk" ? file.code : String(file.source)}`)
    .sort();
}

/** The names of the probes in `config.plugins`, in its order. */
function probeList(names: string[]): Plugin {
  return {
    name: "test:plugin-list",
    configResolved(resolved) {
      names.length = 0;
      for (const plugin of resolved.plugins) {
        if (plugin.name.startsWith("probe-")) names.push(plugin.name);
      }
    },
  };
}

async function serve(
  root: string,
  plugins: PluginOption[],
  customLogger?: Logger,
): Promise<ViteDevServer> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    ...(customLogger === undefined ? {} : { customLogger }),
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, preTransformRequests: false, watch: null },
    plugins: [...plugins, END, withoutPrebundle()],
  });
  servers.push(server);
  await server.listen();
  return server;
}

/** The code the server answers for a file it has not transformed yet. */
async function served(server: ViteDevServer, file: string): Promise<string> {
  write(server.config.root, file, "export const value = 1;\n");
  const result = await server.transformRequest(`/${file}`);
  return result?.code ?? "";
}

/** The status of the generated page of the listening server. */
async function pageStatus(server: ViteDevServer): Promise<number> {
  const address = server.httpServer?.address();
  if (typeof address !== "object" || address === null) throw new Error("no server address");
  const answer = await fetch(`http://127.0.0.1:${address.port}/index.html`);
  return answer.status;
}

/**
 * Runs `body` in a Node process whose current folder is `cwd`, with `gwen`, `build` and
 * `createLogger` in scope. It loads `gwen()` from the source of this package.
 */
function runChild(cwd: string, body: string): { status: number | null; out: string; err: string } {
  const script = `
import { build, createLogger, createServer, loadConfigFromFile } from ${JSON.stringify(import.meta.resolve("vite"))};
const tests = await loadConfigFromFile(
  { command: "serve", mode: "test" },
  ${JSON.stringify(join(PACKAGE, "vitest.config.ts"))},
);
const loader = await createServer({
  configFile: false,
  root: ${JSON.stringify(PACKAGE)},
  logLevel: "silent",
  resolve: { alias: tests.config.resolve.alias },
  define: { __GWEN_DEV__: "false" },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
});
const { gwen } = await loader.ssrLoadModule(${JSON.stringify(join(PACKAGE, "src/index.ts"))});
try {
${body}
} finally {
  await loader.close();
}
`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd,
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  return { status: run.status, out: run.stdout.trim(), err: run.stderr };
}

type ByHand = (userConfig: { root: string }, env: ConfigEnv) => unknown;

/** The `config` hook of `gwen()` is a plain function: a tool can call it by hand. */
function isByHand(hook: unknown): hook is ByHand {
  return typeof hook === "function";
}

it("vite.plugins", { timeout: TIMEOUT }, async () => {
  const root = game({ "gwen.config.ts": config('[probe("game")]') });
  await buildGame(root, gwen({ root }));
  expect(hooksOf(root, "game")).toEqual(BUILD_HOOKS);
});

it("addVitePlugin", { timeout: TIMEOUT }, async () => {
  const root = game({
    "gwen.config.ts": PLAIN_CONFIG,
    "src/modules/m.ts": localModule('kit.addVitePlugin(probe("m"));'),
  });
  await buildGame(root, gwen({ root }));
  expect(hooksOf(root, "m")).toEqual(BUILD_HOOKS);
});

it("extenders", { timeout: TIMEOUT }, async () => {
  const root = game({
    "gwen.config.ts": PLAIN_CONFIG,
    "src/modules/m.ts": localModule('kit.extendViteConfig(() => ({ plugins: [probe("x")] }));'),
  });
  await buildGame(root, gwen({ root }));
  expect(hooksOf(root, "x")).toEqual(BUILD_HOOKS);
});

it("dev hooks", { timeout: TIMEOUT }, async () => {
  const root = threeWays();
  const server = await serve(root, gwen({ root }));
  await server.transformRequest("/main.ts");
  server.watcher.emit("change", join(root, "main.ts"));
  const wanted = ["config", "configResolved", "configureServer", "hotUpdate", "transform"];
  for (const tag of ["m", "x", "game"]) {
    await expect
      .poll(() => hooksOf(root, tag).filter((hook) => wanted.includes(hook)))
      .toEqual(wanted);
  }
});

it("newest instance", { timeout: TIMEOUT }, async () => {
  const root = threeWays();
  const names: string[] = [];
  const plugins = [...gwen({ root }), probeList(names)];
  await buildGame(root, plugins);
  const tags = ["m", "x", "game"];
  const first = tags.flatMap((tag) => instancesOf(root, tag));
  clearLog(root);
  await buildGame(root, plugins);
  expect(names).toEqual(["probe-m", "probe-x", "probe-game"]);
  for (const tag of tags) {
    const second = instancesOf(root, tag);
    expect(second).toHaveLength(1);
    expect(Number(second[0])).toBeGreaterThan(Math.max(...first));
  }
});

it("game last", { timeout: TIMEOUT }, async () => {
  const root = threeWays();
  const names: string[] = [];
  await buildGame(root, [...gwen({ root }), probeList(names)]);
  expect(names).toEqual(["probe-m", "probe-x", "probe-game"]);
  expect(transformOrder(root, "main.ts")).toEqual(["m", "x", "game"]);
});

it("enforce, apply", { timeout: TIMEOUT }, async () => {
  const root = game({
    "gwen.config.ts": config(
      '[probe("normal"), probe("serve", { apply: "serve" }), probe("pre", { enforce: "pre" })]',
    ),
    "src/modules/m.ts": localModule('kit.addVitePlugin(probe("post", { enforce: "post" }));'),
  });
  await buildGame(root, gwen({ root }));
  expect(transformOrder(root, "main.ts")).toEqual(["pre", "normal", "post"]);
  expect(hooksOf(root, "serve")).toEqual([]);
});

it("plain Vite code", { timeout: TIMEOUT }, async () => {
  const source = `import { defineSystem } from "@gwenjs/core/system";
const speed: number = 2;
export const Move = defineSystem(() => speed);
`;
  const added = game({
    "gwen.config.ts": config('[record("pre", "pre"), record("normal"), record("post", "post")]'),
    "main.ts": source,
  });
  await buildGame(added, gwen({ root: added }));
  const plain = game({ "gwen.config.ts": PLAIN_CONFIG, "main.ts": source });
  const seen: string[] = [];
  const beside = (tag: string, enforce?: "pre" | "post"): Plugin => ({
    name: `record-${tag}`,
    ...(enforce === undefined ? {} : { enforce }),
    transform(code, id) {
      if (basename(id) === "main.ts") seen.push(JSON.stringify([tag, code]));
    },
  });
  await buildGame(plain, [
    ...gwen({ root: plain }),
    beside("pre", "pre"),
    beside("normal"),
    beside("post", "post"),
  ]);
  expect(seen).toHaveLength(3);
  expect(lines(added)).toEqual(seen);
});

it("value forms", { timeout: TIMEOUT }, async () => {
  const root = game({
    "gwen.config.ts": config(
      '[false, [probe("nested"), false], Promise.resolve(probe("promised"))]',
    ),
  });
  await buildGame(root, gwen({ root }));
  expect(hooksOf(root, "nested")).toEqual(BUILD_HOOKS);
  expect(hooksOf(root, "promised")).toEqual(BUILD_HOOKS);
});

it("restart swap", { timeout: TIMEOUT }, async () => {
  const root = game({ "gwen.config.ts": config('[probe("old")]') });
  const server = await serve(root, gwen({ root }));
  expect(await served(server, "a.js")).toContain("// ran:old");
  write(root, "gwen.config.ts", config('[probe("new")]'));
  await server.restart();
  const code = await served(server, "b.js");
  expect(code).toContain("// ran:new");
  expect(code).not.toContain("// ran:old");
});

it("broken config", { timeout: TIMEOUT }, async () => {
  const root = game({ "gwen.config.ts": config('[probe("old")]') });
  const server = await serve(root, gwen({ root }));
  write(root, "gwen.config.ts", "export default {\n");
  await server.restart();
  expect(await pageStatus(server)).toBe(200);
  expect(await served(server, "a.js")).toContain("// ran:old");
  write(root, "gwen.config.ts", config('[probe("new")]'));
  await server.restart();
  const code = await served(server, "b.js");
  expect(code).toContain("// ran:new");
  expect(code).not.toContain("// ran:old");
});

it("one evaluation", { timeout: TIMEOUT }, async () => {
  const root = game({
    "gwen.config.ts": `${config('[probe("game")]')}note("config-read");\n`,
    "src/modules/m.ts": localModule(
      `note("setup");
    kit.addVitePlugin({ name: "added-by-m" });
    kit.extendViteConfig((seen) => {
      note("extender " + JSON.stringify([seen.define, (seen.plugins ?? []).map((p) => p.name)]));
      return {};
    });`,
    ),
  });
  const evaluations = (): string[] =>
    lines(root).filter((line) => /^(config-read|setup|extender)/.test(line));
  const once = ["config-read", "setup", 'extender [{"__GWEN_POSE3D__":"true"},["added-by-m"]]'];
  // The folder of the list is spelled another way than the root Vite gets.
  const plugins = gwen({ root: relative(process.cwd(), root) });

  await buildGame(root, plugins);
  expect(hooksOf(root, "game")).toEqual(BUILD_HOOKS);
  expect(evaluations()).toEqual(once);

  clearLog(root);
  const server = await serve(root, plugins);
  expect(evaluations()).toEqual(once);

  clearLog(root);
  await server.restart();
  expect(evaluations()).toEqual(once);
});

it("unused exits 0", { timeout: TIMEOUT }, () => {
  const empty = game();
  const run = runChild(
    empty,
    `const last = gwen().at(-1);
console.log(JSON.stringify([last.name, typeof last.then]));`,
  );
  expect(run.err).toBe("");
  expect(run.status).toBe(0);
  expect(run.out).toBe('["gwen:project-plugins","function"]');
});

it("root option", { timeout: TIMEOUT }, async () => {
  const root = game({ "gwen.config.ts": config('[probe("game")]') });
  const { logger, warnings } = collectingLogger();
  expect(process.cwd()).not.toBe(root);
  await buildGame(root, gwen({ root }), logger);
  expect(transformOrder(root, "main.ts")).toEqual(["game"]);
  expect(warnings).toEqual([]);
});

it("root warning", { timeout: TIMEOUT }, async () => {
  const warningsOf = async (root: string, list?: string): Promise<string[]> => {
    const { logger, warnings } = collectingLogger();
    await buildGame(root, gwen(list === undefined ? {} : { root: list }), logger);
    return warnings;
  };
  const without = game({ "gwen.config.ts": config("[false, []]") });
  const other = game({ "gwen.config.ts": config('[probe("other")]') });

  // A wrong `root`: its plugin is in the list, and Vite's root adds none.
  const wrong = await warningsOf(without, other);
  expect(wrong).toHaveLength(1);
  expect(wrong[0]).toContain(`the plugins added in ${other} run in this game`);
  expect(wrong[0]).not.toContain("do not run");
  expect(wrong[0]).toContain(`gwen({ root: "${without}" })`);

  // The same when a module of the wrong folder adds the plugin: the load of Vite's root comes after.
  const fromModule = game({
    "gwen.config.ts": PLAIN_CONFIG,
    "src/modules/m.ts": localModule('kit.addVitePlugin(probe("m"));'),
  });
  const silent = await warningsOf(without, fromModule);
  expect(hooksOf(fromModule, "m")).toEqual(BUILD_HOOKS);
  expect(silent).toHaveLength(1);
  expect(silent[0]).toContain(`the plugins added in ${fromModule} run in this game`);
  expect(silent[0]).toContain(`gwen({ root: "${without}" })`);

  // The other folder adds a plugin that a build does not run: no plugin on either side.
  const serveOnly = game({ "gwen.config.ts": config('[probe("s", { apply: "serve" })]') });
  expect(await warningsOf(without, serveOnly)).toEqual([]);

  // No plugin on either side: nothing is lost, so nothing to say.
  expect(await warningsOf(without)).toEqual([]);
  expect(await warningsOf(without, game({ "gwen.config.ts": PLAIN_CONFIG }))).toEqual([]);
});

it("no plugins key", { timeout: TIMEOUT }, async () => {
  const root = game({ "gwen.config.ts": config('[probe("game")]') });
  const hook: unknown = gwen({ root })[0]?.config;
  if (!isByHand(hook)) throw new Error("gwen() has no config hook");
  const result = await hook({ root }, { command: "build", mode: "production" });
  expect(Object.keys(Object(result))).toContain("optimizeDeps");
  expect(Object.keys(Object(result))).not.toContain("plugins");
});

it("same output", { timeout: TIMEOUT }, async () => {
  const root = game({ "gwen.config.ts": PLAIN_CONFIG });
  const all = gwen({ root });
  expect(all.at(-1)?.name).toBe("gwen:project-plugins");
  const without = gwen({ root }).slice(0, -1);
  const files = await buildGame(root, all);
  expect(files.map((file) => file.split("\n")[0])).toContain("index.html");
  expect(await buildGame(root, without)).toEqual(files);
});

it("default root", { timeout: TIMEOUT }, () => {
  const root = game({
    "gwen.config.ts": config('[probe("game")]'),
    "main.ts": "export const value = 1;\n",
  });
  const run = runChild(
    root,
    `const warnings = [];
const logger = { ...createLogger("silent"), warn: (message) => warnings.push(message) };
await build({
  configFile: false,
  logLevel: "silent",
  customLogger: logger,
  plugins: gwen(),
  build: { write: false, rolldownOptions: { external: [/^@gwenjs\\//] } },
});
console.log(JSON.stringify(warnings.filter((message) => message.includes("[gwen-vite]"))));`,
  );
  expect(run.status, run.err).toBe(0);
  expect(transformOrder(root, "main.ts")).toEqual(["game"]);
  expect(run.out).toBe("[]");
});

/** The error of a build whose module `m` gives `value` to `kit.addVitePlugin`. */
async function refusedBuild(value: string): Promise<string> {
  const root = game({
    "gwen.config.ts": PLAIN_CONFIG,
    "src/modules/m.ts": localModule(`kit.addVitePlugin(${value});`),
  });
  return buildGame(root, gwen({ root })).then(
    () => "the build passed",
    (error: unknown) => String(error),
  );
}

/** What the message of a refused value says: the module, what it received, then the cure. */
function refusal(received: string): RegExp {
  const cure = "Call it once for each plugin, or use kit\\.extendViteConfig\\(";
  return new RegExp(`Module "m" setup\\(\\) threw: [^\\n]*It received ${received}\\. ${cure}`);
}

it("a list fails the build", { timeout: TIMEOUT }, async () => {
  expect(await refusedBuild('[probe("m")]')).toMatch(refusal("a list"));
});

it("a promise fails the build", { timeout: TIMEOUT }, async () => {
  expect(await refusedBuild('Promise.resolve(probe("m"))')).toMatch(refusal("a promise"));
});

it("false fails the build", { timeout: TIMEOUT }, async () => {
  expect(await refusedBuild("false")).toMatch(refusal("false"));
});

it("no name fails the build", { timeout: TIMEOUT }, async () => {
  expect(await refusedBuild('{ enforce: "pre" }')).toMatch(refusal("an object with no name"));
});

it("a lost game plugin fails the build", { timeout: TIMEOUT }, () => {
  // The config also notes its loader: a native import has no `require`.
  const root = game({
    "gwen.config.ts": `${config('[probe("game")]')}note("require " + typeof require);\n`,
  });
  // A folder with no `gwen.config.ts`, then one whose config adds a plugin of its own.
  for (const folder of [game(), game({ "gwen.config.ts": config('[probe("other")]') })]) {
    // In production an error has no `hint`: the message holds what to write.
    const run = runChild(
      folder,
      `process.env.NODE_ENV = "production";
const failed = await build({
  root: ${JSON.stringify(root)},
  configFile: false,
  logLevel: "silent",
  plugins: gwen(),
  build: { write: false },
}).then(
  () => null,
  (error) => ({ code: error.code, message: error.message, hint: error.hint ?? null }),
);
console.log(JSON.stringify(failed));`,
    );
    expect(run.status, run.err).toBe(0);
    const failed: unknown = JSON.parse(run.out.split("\n").at(-1) ?? "");
    expect(failed).toMatchObject({ code: "VITE:PROJECT_ROOT_MISMATCH", hint: null });
    const message = String(Object(failed)["message"]);
    expect(message).toContain(folder);
    expect(message).toContain(`gwen({ root: "${root}" })`);
  }
  expect(hooksOf(root, "game")).toEqual([]);
  // The folder with no config loaded nothing: this load stays the first one, a native import.
  expect(lines(root)).toContain("require undefined");
});

it("a lost module plugin fails the build", { timeout: TIMEOUT }, async () => {
  // The current folder of the suite has no `gwen.config.ts`.
  for (const body of [
    'kit.addVitePlugin(probe("m"));',
    'kit.extendViteConfig(() => ({ plugins: [probe("m")] }));',
  ]) {
    const root = game({ "gwen.config.ts": PLAIN_CONFIG, "src/modules/m.ts": localModule(body) });
    await expect(buildGame(root, gwen())).rejects.toMatchObject({
      code: "VITE:PROJECT_ROOT_MISMATCH",
      message: expect.stringContaining(`gwen({ root: "${root}" })`),
    });
    expect(hooksOf(root, "m")).toEqual([]);
  }
});

it("a lost plugin fails the dev server", { timeout: TIMEOUT }, async () => {
  const root = game({ "gwen.config.ts": config('[probe("game")]') });
  await expect(serve(root, gwen())).rejects.toMatchObject({
    code: "VITE:PROJECT_ROOT_MISMATCH",
    message: expect.stringContaining(`gwen({ root: "${root}" })`),
  });
});

/** A build of `root` from the folder of the suite, which has no `gwen.config.ts`. */
async function warningsWithoutRoot(root: string): Promise<string[]> {
  const { logger, warnings } = collectingLogger();
  await buildGame(root, gwen(), logger);
  return warnings;
}

it("a promise of nothing is not lost", { timeout: TIMEOUT }, async () => {
  for (const value of ["false", "[]", "undefined", "[Promise.resolve(false)]"]) {
    const root = game({ "gwen.config.ts": config(`[Promise.resolve(${value})]`) });
    await expect(warningsWithoutRoot(root), value).resolves.toEqual([]);
  }
});

it("a serve plugin is not lost by a build", { timeout: TIMEOUT }, async () => {
  // The function sees the command of Vite, and a config that holds the mode.
  const root = game({
    "gwen.config.ts": config(
      `[probe("s", { apply: "serve" }), probe("f", {
        apply: (config, env) => env.command === "serve" || config.mode !== env.mode,
      })]`,
    ),
  });
  await expect(warningsWithoutRoot(root)).resolves.toEqual([]);
});

it("a build plugin is not lost by a dev server", { timeout: TIMEOUT }, async () => {
  const root = game({
    "gwen.config.ts": config(
      `[probe("b", { apply: "build" }), probe("f", { apply: (_, env) => env.command === "build" })]`,
    ),
  });
  const { logger, warnings } = collectingLogger();
  await serve(root, gwen(), logger);
  expect(warnings).toEqual([]);
});

it("vite preview only warns", { timeout: TIMEOUT }, async () => {
  /** The warnings of a preview of the build of `root`, run from the folder of the suite. */
  const previewed = async (plugins: string): Promise<{ root: string; warnings: string[] }> => {
    const root = game({ "gwen.config.ts": config(plugins) });
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen({ root }), END],
      build: { rolldownOptions: { external: [/^@gwenjs\//] } },
    });
    const { logger, warnings } = collectingLogger();
    const server = await preview({
      root,
      configFile: false,
      logLevel: "silent",
      customLogger: logger,
      plugins: gwen(),
      preview: { host: "127.0.0.1", port: 0 },
    });
    await server.close();
    return { root, warnings };
  };
  const lost = await previewed('[probe("game")]');
  expect(lost.warnings).toHaveLength(1);
  expect(lost.warnings[0]).toContain(
    `the plugins added in ${lost.root} do not run in this preview`,
  );
  expect(lost.warnings[0]).toContain(`gwen({ root: "${lost.root}" })`);
  expect((await previewed('[probe("b", { apply: "build" })]')).warnings).toEqual([]);
});

it("a promised or mixed plugin is still lost", { timeout: TIMEOUT }, async () => {
  for (const plugins of [
    '[Promise.resolve(probe("game"))]',
    `[false, probe("s", { apply: "serve" }), Promise.resolve([
      probe("game", { apply: (_, env) => env.command === "build" }),
    ])]`,
  ]) {
    const root = game({ "gwen.config.ts": config(plugins) });
    await expect(buildGame(root, gwen())).rejects.toMatchObject({
      code: "VITE:PROJECT_ROOT_MISMATCH",
    });
  }
});

it("the line to write escapes the folder", { timeout: TIMEOUT }, async () => {
  // A quote stands for the backslashes of a Windows path: both need the escape.
  const root = game({ "gwen.config.ts": config('[probe("game")]') }, 'gwen-"quoted"-');
  await expect(buildGame(root, gwen())).rejects.toMatchObject({
    message: expect.stringContaining(`gwen({ root: ${JSON.stringify(root)} })`),
  });
});
