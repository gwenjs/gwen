/**
 * The game, the configs and the reads of the refused dev restart tests (#2139).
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
import { expect } from "vitest";
import { gwen } from "../src/index.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";
import { KIT_MODULE_IMPORT } from "./kit-module-url.js";

export const TIMEOUT = 60_000;
export const WAIT = { timeout: 30_000, interval: 20 };
const ENTRY_ID = "\0/@gwenjs/gwen-entry";
const LOCAL_PLUGINS_ID = "\0virtual:gwen/local-plugins";
/** An environment runs `buildStart` when it is first asked, not only `client`. */
export const LATE: ServerOptions = { perEnvironmentStartEndDuringDev: true };

/** The game folders of a test file. */
export const roots: string[] = [];
const servers: ViteDevServer[] = [];

/** Closes the servers and removes the folders of a test: each test file runs it after each one. */
export async function release(): Promise<void> {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

/** One config per name: all it brings carries that name. */
export function config(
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
export const throwing = (hook: string): string =>
  `plugins: [{ name: "x", ${hook}() { throw new Error("late-${hook}"); } }]`;

/** A Vite plugin of the config that asks the server for `ask` before the server is ready. */
const early = (ask: string): string =>
  `plugins: [{ name: "early", async configureServer(server) { await server.${ask}; } }]`;
export const ASKS_EARLY = early('pluginContainer.resolveId("/src/main.ts")');
export const TRANSFORMS_EARLY = early('transformRequest("/src/autos.ts")');

/**
 * A feature of the module: a file that imports `play` uses it. The rule names the address the dev
 * server gives `pkg`: the features are read after Vite rewrote the import.
 */
export const FEATURE = `features: [{ name: "feat", flag: "__GWEN_FEAT__", uses: [{ import: "play", from: "/node_modules/pkg/index.js" }] }],`;

export function writeConfig(root: string, text: string): void {
  writeFileSync(join(root, "gwen.config.ts"), text);
}

export function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** A game folder on the `old` config, with the files of the three configs. */
export function game(): string {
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

export async function open(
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
export async function refused(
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

export function textOf(result: unknown): string {
  if (typeof result === "string") return result;
  if (typeof result !== "object" || result === null) return "";
  return "code" in result && typeof result.code === "string" ? result.code : "";
}

export const marks = (text: string, pattern: RegExp): string[] => [
  ...new Set(text.match(pattern) ?? []),
];

/** The served text of a file of the game, or why it is not served. */
export async function served(server: ViteDevServer, file: string, environment = "client") {
  const path = join(server.config.root, file);
  return Promise.resolve(server.environments[environment]?.transformRequest(path)).then(
    (result) => ({ code: textOf(result), error: "" }),
    (error: unknown) => ({ code: "", error: String(error) }),
  );
}

/** The source transforms that ran on a served file. */
export async function ran(server: ViteDevServer, environment = "client"): Promise<string[]> {
  const { code, error } = await served(server, "src/main.ts", environment);
  return error === "" ? marks(code, /ran-[a-z]+/g) : [error];
}

export async function css(server: ViteDevServer): Promise<string[]> {
  const entry = textOf(await server.pluginContainer.load(ENTRY_ID));
  return marks(entry, /(?:old|bad|good)\.css/g);
}

/** What the server answers, one value per thing a config brings. */
export async function answers(server: ViteDevServer) {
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

export const answersOf = (name: string) => ({
  css: [`${name}.css`],
  plugin: [`${name}-plugin`],
  contract: `${name}-visual.ts`,
  define: `"${name}"`,
  autoImports: [`${name}-auto`],
  localPlugins: [`local-${name}`],
  transform: [`ran-${name}`],
});

/** The auto-imports the files of `.gwen/types` name. */
export function typed(root: string): string[] {
  const dir = join(root, ".gwen/types");
  const text = readdirSync(dir).map((file) => readFileSync(join(dir, file), "utf8"));
  return marks(text.join("\n"), /(?:old|bad|good)-auto/g);
}
