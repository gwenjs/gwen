/**
 * A small game on disk with a `gwen.config.ts`, built and served by the Vite config
 * `plugins: [gwen()]`, for the tests of the `optimizer` key.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, type Logger, type ServerOptions, type ViteDevServer } from "vite";
import { expect, vi } from "vitest";
import { gwen, type GwenPluginOptions } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const WAIT = { timeout: 30_000, interval: 100 };

/** What the code of the game holds with the optimizer on. */
export const BOTH = ["_gwen_q", "_gwen_c"];
export const DIRECTIVE = "// @gwen-no-optimize";
/** The one line `{ debug: true }` logs for this game. */
export const SKIP = [expect.stringContaining("[gwen:hot-path] skip src/skipped.ts:")];

const COMPONENTS = `import { defineComponent, Types } from "@gwenjs/core";

export const Angle = defineComponent({ name: "Angle", schema: { rad: Types.f32 } });
export const Spin = defineComponent({ name: "Spin", schema: { turn: Types.f32 } });
`;

/** A system whose row loop is `row`. */
const system = (name: string, row: string): string =>
  `import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { Angle, Spin } from "./components";

export const ${name} = defineSystem("${name}", () => {
  const q = useQuery([Angle, Spin]);
  onUpdate((dt) => {
    for (const chunk of q) {
      for (let i = 0; i < chunk.count; i++) {
        ${row}
      }
    }
  });
});
`;

const roots: string[] = [];
const servers: ViteDevServer[] = [];

/** Closes the servers and removes the folders of a test. */
export async function release(): Promise<void> {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** A game folder. `config` is the object `gwen.config.ts` exports; `head` starts its system file. */
export function game(config: string, head = ""): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-optimizer-")));
  roots.push(root);
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "vite"]) {
    symlinkSync(join(packages, name), join(root, "node_modules", "@gwenjs", name), "dir");
  }
  write(root, "package.json", '{ "name": "optimizer-game", "type": "module" }\n');
  writeConfig(root, config);
  write(root, "src/components.ts", COMPONENTS);
  const spin = system("Spinner", "chunk.get(Angle).rad[i] += chunk.get(Spin).turn[i] * dt;");
  write(root, "src/system.ts", head === "" ? spin : `${head}\n${spin}`);
  // A template literal is a form the unit leaves alone: the loop `{ debug: true }` logs.
  write(root, "src/skipped.ts", system("Skipper", "chunk.get(Angle).rad[i] = `${i}`.length;"));
  write(
    root,
    "src/main.ts",
    'export { Spinner } from "./system";\nexport { Skipper } from "./skipped";\n',
  );
  return root;
}

export function writeConfig(root: string, config: string): void {
  writeFileSync(join(root, "gwen.config.ts"), `export default ${config};\n`);
}

function collecting(logs: string[]): Logger {
  const logger = createLogger("silent");
  const push = (message: string): void => {
    logs.push(message);
  };
  logger.info = push;
  logger.warn = push;
  logger.error = push;
  return logger;
}

export const skips = (logs: readonly string[]): string[] =>
  logs.filter((line) => line.startsWith("[gwen:hot-path] skip "));

/** The hoisted names of `code`. Code without the query of the game is given back whole. */
function namesIn(code: string): string[] | string {
  if (!code.includes("useQuery")) return code === "" ? "no code" : code;
  return BOTH.filter((name) => code.includes(name));
}

/** A production build: the code of the game, not minified, or why it failed. */
export async function built(root: string, options?: GwenPluginOptions) {
  const logs: string[] = [];
  try {
    const result = await build({
      configFile: false,
      root,
      mode: "production",
      customLogger: collecting(logs),
      plugins: [gwen(options)],
      build: {
        write: false,
        minify: false,
        lib: { entry: "src/main.ts", formats: ["es"], fileName: "main" },
        rolldownOptions: { external: [/^@gwenjs\//] },
      },
    });
    const parts: string[] = [];
    for (const group of Array.isArray(result) ? result : [result]) {
      if (!("output" in group)) continue;
      for (const item of group.output) if (item.type === "chunk") parts.push(item.code);
    }
    const code = parts.join("\n");
    return { code, hoisted: namesIn(code), skips: skips(logs) };
  } catch (error) {
    return { code: "", hoisted: String(error), skips: skips(logs) };
  }
}

export interface Dev {
  readonly root: string;
  readonly logs: string[];
  /** Why the server did not start, `""` when it did. */
  error: string;
  server: ViteDevServer | undefined;
}

/** A dev server on the game. */
export async function start(
  root: string,
  options?: GwenPluginOptions,
  server: ServerOptions = {},
): Promise<Dev> {
  const logs: string[] = [];
  const dev: Dev = { root, logs, error: "", server: undefined };
  try {
    dev.server = await createServer({
      configFile: false,
      root,
      customLogger: collecting(logs),
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
      plugins: [gwen(options), withoutPrebundle()],
      server: { middlewareMode: true, hmr: false, fs: { strict: false }, ...server },
    });
    servers.push(dev.server);
  } catch (error) {
    dev.error = String(error);
  }
  return dev;
}

/** What `environment` serves of `file`: its hoisted names, or why it serves nothing. */
export async function hoisted(dev: Dev, file = "src/system.ts", environment = "client") {
  if (dev.server === undefined) return dev.error;
  const result = await dev.server.environments[environment]?.transformRequest(join(dev.root, file));
  return namesIn(result?.code ?? "");
}

const restarts = (logs: readonly string[]): number =>
  logs.filter((line) => line === "server restarted." || line === "server restart failed").length;

/**
 * Saves `gwen.config.ts` and waits for the restart the watcher starts, passed or refused. Before
 * the watch is live the system can lose a save, so it writes until the watcher reports the file.
 */
export async function save(dev: Dev, config: string): Promise<void> {
  const { server, root, logs } = dev;
  if (server === undefined) return;
  const file = join(root, "gwen.config.ts");
  const before = restarts(logs);
  let reported = false;
  const see = (changed: string): void => {
    reported ||= changed === file;
  };
  server.watcher.on("add", see).on("change", see);
  let saves = 0;
  await vi.waitFor(() => {
    // One more space each time: Chokidar drops a change that leaves the file as it was.
    if (!reported) writeConfig(root, `${config}${" ".repeat((saves += 1))}`);
    expect(reported).toBe(true);
  }, WAIT);
  await vi.waitFor(() => {
    expect(restarts(logs)).toBeGreaterThan(before);
  }, WAIT);
}
