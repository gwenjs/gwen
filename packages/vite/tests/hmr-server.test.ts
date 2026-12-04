/** The dev server reports every reload it decides. An edit inside a folder is left to Vite. */
import { EventEmitter } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateScenesDts } from "@gwenjs/app";
import { resolveConfig, type HotPayload, type Plugin, type ViteDevServer } from "vite";
import { ViteErrorCodes } from "../src/error-codes.js";
import { gwen } from "../src/index.js";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { flatPlugins } from "./hmr-helpers.js";
import { createServer } from "./isolated-server.js";

type WatchEvent = "change" | "add" | "unlink";

/** Everything the fake server records, in call order. */
type Call =
  | { kind: "send"; payload: unknown }
  | { kind: "invalidate"; id: string }
  | { kind: "log"; level: "info" | "warn" | "error"; message: string }
  | { kind: "restart" };

/** The `code` of a `gwen:hmr-reload` payload, or "" when the payload has none. */
function reloadCode(payload: unknown): string {
  if (typeof payload !== "object" || payload === null) return "";
  const data: unknown = Reflect.get(payload, "data");
  if (typeof data !== "object" || data === null) return "";
  const code: unknown = Reflect.get(data, "code");
  return typeof code === "string" ? code : "";
}

class FakeWatcher extends EventEmitter {
  readonly added: string[] = [];
  readonly unwatched: string[] = [];
  add(path?: string): this {
    if (path !== undefined) this.added.push(path);
    return this;
  }
  unwatch(path: string): this {
    this.unwatched.push(path);
    return this;
  }
}

class FakeServer {
  readonly calls: Call[] = [];
  /** When true, `restart()` rejects with `restart refused`. */
  restartFails = false;
  readonly watcher = new FakeWatcher();
  readonly config: {
    root: string;
    logger: Record<"info" | "warn" | "error", (message: string) => void>;
  };
  readonly moduleGraph = {
    getModuleById: (id: string): { id: string } => ({ id }),
    invalidateModule: (mod: { id: string }): void => {
      this.calls.push({ kind: "invalidate", id: mod.id });
    },
  };
  /** Vite 8 exposes one channel as `ws` and one as `hot`: both land in the same log. */
  readonly ws = {
    send: (payload: unknown): void => {
      this.calls.push({ kind: "send", payload });
    },
    on: (): void => {},
  };
  readonly hot = this.ws;
  readonly middlewares = { use: (): void => {} };
  /** The specifiers `pluginContainer.resolveId` was asked, in order. */
  readonly asked: string[] = [];
  /** What each specifier resolves to. An absent key resolves to null. */
  readonly resolves = new Map<string, string>();
  /** When set, `resolveId` waits for it: the server can close while a binary is resolving. */
  gate: Promise<void> | undefined;
  /** When set, `resolveId` rejects with this error. */
  failure: Error | undefined;
  /** Called when `resolveId` is reached, before it waits for the gate. */
  onAsked: () => void = () => {};
  readonly pluginContainer = {
    resolveId: async (specifier: string): Promise<{ id: string } | null> => {
      this.asked.push(specifier);
      this.onAsked();
      await this.gate;
      if (this.failure !== undefined) throw this.failure;
      const id = this.resolves.get(specifier);
      return id === undefined ? null : { id };
    },
  };

  constructor(root: string) {
    const log = (level: "info" | "warn" | "error") => (message: string) => {
      this.calls.push({ kind: "log", level, message });
    };
    this.config = { root, logger: { info: log("info"), warn: log("warn"), error: log("error") } };
  }

  get sent(): unknown[] {
    const out: unknown[] = [];
    for (const call of this.calls) if (call.kind === "send") out.push(call.payload);
    return out;
  }

  get invalidated(): string[] {
    const out: string[] = [];
    for (const call of this.calls) if (call.kind === "invalidate") out.push(call.id);
    return out;
  }

  get logged(): string[] {
    const out: string[] = [];
    for (const call of this.calls)
      if (call.kind === "log") out.push(`${call.level}:${call.message}`);
    return out;
  }

  /** Send codes and restarts, in call order. */
  get order(): string[] {
    const out: string[] = [];
    for (const call of this.calls) {
      if (call.kind === "send") out.push(`send:${this.codeOf(call.payload)}`);
      else if (call.kind === "restart") out.push("restart");
    }
    return out;
  }

  codeOf(payload: unknown): string {
    return reloadCode(payload);
  }

  restart(): Promise<void> {
    this.calls.push({ kind: "restart" });
    if (this.restartFails) return Promise.reject(new Error("restart refused"));
    return Promise.resolve();
  }
}

/** What `server.ws.send` receives for one reason. */
function reload(code: string, file: string, reason: string): unknown {
  return { type: "custom", event: "gwen:hmr-reload", data: { code, file, reason } };
}

function hookOf(plugin: Plugin, name: string): (...args: unknown[]) => unknown {
  const found: unknown = Reflect.get(plugin, name);
  if (typeof found !== "function") throw new Error(`${plugin.name} has no ${name}`);
  return (...args: unknown[]) => Reflect.apply(found, plugin, args);
}

function pluginNamed(option: ReturnType<typeof gwen>, name: string): Plugin {
  const found = flatPlugins(option).find((plugin) => plugin.name === name);
  if (found === undefined) throw new Error(`no plugin named ${name}`);
  return found;
}

/** Vite 8: an update reaches `handleHotUpdate` AND the watcher; add and unlink reach the watcher only. */
async function fire(
  plugins: readonly Plugin[],
  server: FakeServer,
  event: WatchEvent,
  file: string,
): Promise<void> {
  if (event === "change") {
    for (const plugin of plugins) {
      const handle: unknown = Reflect.get(plugin, "handleHotUpdate");
      if (typeof handle !== "function") continue;
      Reflect.apply(handle, plugin, [
        { file, server, modules: [], timestamp: 0, read: () => Promise.resolve("") },
      ]);
    }
  }
  server.watcher.emit(event, file);
  await settle();
}

/** Lets every queued microtask run: the coalescing of a burst of watcher events. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
}

async function serve(plugins: readonly Plugin[], server: FakeServer): Promise<void> {
  const config = await resolveConfig(
    { configFile: false, root: server.config.root, logLevel: "silent" },
    "serve",
  );
  // Vite's order: `config`, `configResolved`, then `configureServer`.
  for (const plugin of plugins) {
    const configure: unknown = Reflect.get(plugin, "config");
    if (typeof configure === "function") {
      await Reflect.apply(configure, plugin, [
        { root: server.config.root },
        { command: "serve", mode: "development" },
      ]);
    }
  }
  for (const plugin of plugins) {
    const resolved: unknown = Reflect.get(plugin, "configResolved");
    if (typeof resolved === "function") Reflect.apply(resolved, plugin, [config]);
  }
  for (const plugin of plugins) {
    const configure: unknown = Reflect.get(plugin, "configureServer");
    if (typeof configure === "function") await Reflect.apply(configure, plugin, [server]);
  }
}

const SRC = fileURLToPath(new URL("../src", import.meta.url));

let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-hmr-server-")));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(file: string, text = "export const x = 1;\n"): string {
  const full = join(root, file);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  return full;
}

describe("discovered folders: no silent full-reload", () => {
  const FOLDERS = [
    { plugin: "gwen:actor", dir: "src/actors", virtual: "\0virtual:gwen/actors" },
    { plugin: "gwen:layout", dir: "src/layouts", virtual: "\0virtual:gwen/layouts" },
    { plugin: "gwen:local-plugins", dir: "src/plugins", virtual: "\0virtual:gwen/local-plugins" },
  ] as const;

  function composite(): Plugin[] {
    return flatPlugins(
      gwenVitePlugin({
        actors: { dir: "src/actors" },
        layout: { include: ["src/layouts/**/*.ts"] },
        localPlugins: { dir: "src/plugins" },
        localModules: { dir: "src/modules" },
      }),
    );
  }

  it.each(FOLDERS)(
    "a change in $dir sends nothing: Vite propagates it to the accepting module",
    async ({ dir, plugin }) => {
      const plugins = composite();
      const server = new FakeServer(root);
      await serve(plugins, server);
      await fire([pluginNamed(plugins, plugin)], server, "change", write(`${dir}/boss.ts`));
      expect(server.sent).toEqual([]);
    },
  );

  it.each(
    FOLDERS.flatMap((folder) => [
      { ...folder, event: "add" as const, verb: "added" },
      { ...folder, event: "unlink" as const, verb: "removed" },
    ]),
  )(
    "$event of a file in $dir sends HMR_FILE_LIST_CHANGED and invalidates its virtual module",
    async ({ dir, event, plugin, verb, virtual }) => {
      const plugins = composite();
      const server = new FakeServer(root);
      await serve(plugins, server);
      await fire([pluginNamed(plugins, plugin)], server, event, write(`src/elsewhere/other.ts`));
      expect(server.sent).toEqual([]);
      await fire([pluginNamed(plugins, plugin)], server, event, write(`${dir}/boss.ts`));
      expect(server.sent).toEqual([
        reload(
          ViteErrorCodes.HMR_FILE_LIST_CHANGED,
          `${dir}/boss.ts`,
          `${dir}/boss.ts was ${verb}`,
        ),
      ]);
      expect(server.invalidated).toEqual([virtual]);
    },
  );

  it("a folder with hmr false sends no file-list reload while its sibling with hmr true does", async () => {
    const plugins = flatPlugins(
      gwenVitePlugin({
        actors: { dir: "src/actors", hmr: false },
        localPlugins: { dir: "src/plugins", hmr: true },
      }),
    );
    const server = new FakeServer(root);
    await serve(plugins, server);
    await fire(plugins, server, "add", write("src/actors/boss.ts"));
    expect(server.sent).toEqual([]);
    await fire(plugins, server, "add", write("src/plugins/audio.ts"));
    expect(server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_FILE_LIST_CHANGED,
        "src/plugins/audio.ts",
        "src/plugins/audio.ts was added",
      ),
    ]);
  });

  it("gwen() reports a file added to src/plugins", async () => {
    write("gwen.config.ts", "export default { modules: [] };\n");
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    await serve(plugins, server);
    await hookOf(pluginNamed(plugins, "gwen"), "buildStart")();
    await fire(plugins, server, "add", write("src/plugins/audio.ts"));
    expect(server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_FILE_LIST_CHANGED,
        "src/plugins/audio.ts",
        "src/plugins/audio.ts was added",
      ),
    ]);
  });

  it("unlink then add of the same file in one tick sends the first reason", async () => {
    const plugins = composite();
    const server = new FakeServer(root);
    await serve(plugins, server);
    const file = write("src/actors/boss.ts");
    server.watcher.emit("unlink", file);
    server.watcher.emit("add", file);
    await settle();
    expect(server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_FILE_LIST_CHANGED,
        "src/actors/boss.ts",
        "src/actors/boss.ts was removed",
      ),
    ]);
  });

  it("no source file under packages/vite/src names the full-reload payload", () => {
    const found: string[] = [];
    const visit = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) visit(full);
        else if (full.endsWith(".ts") && readFileSync(full, "utf8").includes('"full-reload"')) {
          found.push(full.slice(SRC.length + 1));
        }
      }
    };
    visit(SRC);
    expect(found).toEqual([]);
  });
});

describe("scenes watcher", () => {
  const SCENE = (name: string, binding = "A"): string =>
    `export const ${binding} = defineScene(${JSON.stringify(name)}, () => {});\n`;

  async function booted(): Promise<{ plugins: Plugin[]; server: FakeServer }> {
    write("gwen.config.ts", "export default { modules: [] };\n");
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    await serve(plugins, server);
    await hookOf(pluginNamed(plugins, "gwen"), "buildStart")();
    return { plugins, server };
  }

  const dts = (): string => readFileSync(join(root, ".gwen", "types", "scenes.d.ts"), "utf8");

  it("a change that keeps the scene names sends nothing", async () => {
    write("src/scenes/a.ts", SCENE("lobby"));
    const { plugins, server } = await booted();
    await fire(plugins, server, "change", write("src/scenes/a.ts", `${SCENE("lobby")}// edited\n`));
    expect(server.sent).toEqual([]);
    expect(dts()).toBe(generateScenesDts(["lobby"]));
  });

  it("a scene rename sends HMR_SCENE_SET_CHANGED and rewrites scenes.d.ts once", async () => {
    write("src/scenes/a.ts", SCENE("lobby"));
    const { plugins, server } = await booted();
    await fire(plugins, server, "change", write("src/scenes/a.ts", SCENE("play")));
    expect(server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_SCENE_SET_CHANGED,
        "src/scenes/a.ts",
        'the scene set changed: added "play", removed "lobby"',
      ),
    ]);
    expect(dts()).toBe(generateScenesDts(["play"]));
    await fire(plugins, server, "change", write("src/scenes/a.ts", `${SCENE("play")}// edited\n`));
    expect(server.sent).toHaveLength(1);
  });

  it.each([
    { event: "add" as const, change: "added" },
    { event: "unlink" as const, change: "removed" },
  ])("a scene file $change sends HMR_SCENE_SET_CHANGED", async ({ event, change }) => {
    write("src/scenes/a.ts", SCENE("lobby"));
    const extra = join(root, "src/scenes/b.ts");
    if (event === "unlink") write("src/scenes/b.ts", SCENE("play", "B"));
    const { plugins, server } = await booted();
    if (event === "add") write("src/scenes/b.ts", SCENE("play", "B"));
    else rmSync(extra);
    await fire(plugins, server, event, extra);
    expect(server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_SCENE_SET_CHANGED,
        "src/scenes/b.ts",
        change === "added"
          ? 'the scene set changed: added "play"'
          : 'the scene set changed: removed "play"',
      ),
    ]);
  });

  it("a new main scene sends HMR_SCENE_SET_CHANGED even when the names are unchanged", async () => {
    write("src/scenes/a.ts", SCENE("play"));
    write("src/scenes/b.ts", SCENE("lobby", "B"));
    const { plugins, server } = await booted();
    write("src/scenes/a.ts", SCENE("lobby"));
    write("src/scenes/b.ts", SCENE("play", "B"));
    await fire(plugins, server, "change", join(root, "src/scenes/a.ts"));
    expect(server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_SCENE_SET_CHANGED,
        "src/scenes/a.ts",
        'the main scene changed from "play" to "lobby"',
      ),
    ]);
  });
});

describe("per-server disposal", () => {
  const scene = (name: string): string =>
    `export const A = defineScene(${JSON.stringify(name)}, () => {});\n`;
  const added = (file: string): unknown =>
    reload(ViteErrorCodes.HMR_FILE_LIST_CHANGED, file, `${file} was added`);
  const sceneChanged = (file: string): unknown =>
    reload(
      ViteErrorCodes.HMR_SCENE_SET_CHANGED,
      file,
      'the scene set changed: added "play", removed "lobby"',
    );

  async function closeServer(server: FakeServer): Promise<void> {
    const close: unknown = Reflect.get(server, "close");
    if (typeof close !== "function") throw new Error("server has no close");
    await Reflect.apply(close, server, []);
  }

  async function pair(): Promise<{ plugins: Plugin[]; first: FakeServer; second: FakeServer }> {
    write("gwen.config.ts", "export default { modules: [] };\n");
    write("src/scenes/a.ts", scene("lobby"));
    const plugins = flatPlugins(gwen());
    const first = new FakeServer(root);
    const second = new FakeServer(root);
    await serve(plugins, first);
    await serve(plugins, second);
    await hookOf(pluginNamed(plugins, "gwen"), "buildStart")();
    return { plugins, first, second };
  }

  it("the new server still reports a file and a scene after the old server closes", async () => {
    const { plugins, first, second } = await pair();
    await closeServer(first);
    await fire(plugins, second, "add", write("src/plugins/x.ts"));
    const sceneFile = write("src/scenes/a.ts", scene("play"));
    await fire(plugins, second, "change", sceneFile);
    expect(second.sent).toEqual([added("src/plugins/x.ts"), sceneChanged("src/scenes/a.ts")]);
  });

  it("a closed server sends nothing for a file or a scene", async () => {
    const { plugins, first, second } = await pair();
    await closeServer(first);
    await fire(plugins, first, "add", write("src/plugins/x.ts"));
    await fire(plugins, first, "change", write("src/scenes/a.ts", scene("play")));
    expect(first.sent).toEqual([]);
    await fire(plugins, second, "add", write("src/plugins/y.ts"));
    expect(second.sent).toEqual([added("src/plugins/y.ts")]);
  });

  it("closing the dev server twice leaves the new server sending", async () => {
    const { plugins, first, second } = await pair();
    await closeServer(first);
    await closeServer(first);
    await fire(plugins, second, "add", write("src/plugins/x.ts"));
    expect(second.sent).toEqual([added("src/plugins/x.ts")]);
  });

  it("a registration after close sends nothing", async () => {
    write("gwen.config.ts", "export default { modules: [] };\n");
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    await serve(plugins, server);
    expect(server.watcher.listenerCount("add")).toBeGreaterThan(0);
    await closeServer(server);
    const afterClose = server.watcher.listenerCount("add");
    expect(afterClose).toBe(0);
    await serve(plugins, server);
    expect(server.watcher.listenerCount("add")).toBe(afterClose);
    await fire(plugins, server, "add", write("src/plugins/audio.ts"));
    expect(server.sent).toEqual([]);
  });
});

describe("configured main scene", () => {
  const scene = (name: string): string =>
    `export const A = defineScene(${JSON.stringify(name)}, () => {});\n`;
  const dts = (): string => readFileSync(join(root, ".gwen", "types", "scenes.d.ts"), "utf8");

  async function withMain(main: string, sceneName: string) {
    write("gwen.config.ts", `export default { modules: [], mainScene: "${main}" };\n`);
    write("src/scenes/a.ts", scene(sceneName));
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    await serve(plugins, server);
    return { plugins, server };
  }

  it("renaming the configured main scene logs the unknown-main error and keeps scenes.d.ts", async () => {
    const { plugins, server } = await withMain("lobby", "lobby");
    await hookOf(pluginNamed(plugins, "gwen"), "buildStart")();
    const before = dts();
    await fire(plugins, server, "change", write("src/scenes/a.ts", scene("play")));
    expect(server.sent).toEqual([]);
    expect(server.logged.join("\n")).toContain(ViteErrorCodes.MAIN_SCENE_UNKNOWN);
    expect(dts()).toBe(before);
  });
});

const ENTRY_ID = "\0/@gwenjs/gwen-entry";
const MODULE_SOURCE = 'export default { meta: { name: "score" }, setup() {} };\n';

function textOf(result: unknown): string {
  if (typeof result === "string") return result;
  if (typeof result !== "object" || result === null) return "";
  const code = Reflect.get(result, "code");
  return typeof code === "string" ? code : "";
}

describe("gwen.config.ts and src/modules restart the server after the reason", () => {
  async function booted(
    configText = "export default { modules: [] };\n",
  ): Promise<{ plugins: Plugin[]; server: FakeServer }> {
    write("gwen.config.ts", configText);
    write("src/modules/score.ts", MODULE_SOURCE);
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    await serve(plugins, server);
    await hookOf(pluginNamed(plugins, "gwen"), "buildStart")();
    return { plugins, server };
  }

  it("a gwen.config.ts change sends HMR_CONFIG_CHANGED, then restarts", async () => {
    const { plugins, server } = await booted();
    await fire(plugins, server, "change", join(root, "gwen.config.ts"));
    expect(server.order).toEqual([`send:${ViteErrorCodes.HMR_CONFIG_CHANGED}`, "restart"]);
    expect(server.sent).toEqual([
      reload(ViteErrorCodes.HMR_CONFIG_CHANGED, "gwen.config.ts", "gwen.config.ts changed"),
    ]);
  });

  it("an atomic save of gwen.config.ts (unlink then add) restarts once", async () => {
    const { server } = await booted();
    const file = join(root, "gwen.config.ts");
    server.watcher.emit("unlink", file);
    server.watcher.emit("add", file);
    await settle();
    expect(server.sent).toEqual([
      reload(ViteErrorCodes.HMR_CONFIG_CHANGED, "gwen.config.ts", "gwen.config.ts was removed"),
    ]);
    expect(server.order).toEqual([`send:${ViteErrorCodes.HMR_CONFIG_CHANGED}`, "restart"]);
  });

  it.each(["change", "add", "unlink"] as const)(
    "gwen(): %s of a file in src/modules sends HMR_MODULE_CHANGED, then restarts",
    async (event) => {
      const { plugins, server } = await booted();
      const verb = event === "change" ? "changed" : event === "add" ? "was added" : "was removed";
      await fire(plugins, server, event, write("src/other.ts"));
      expect(server.order).toEqual([]);
      await fire(plugins, server, event, join(root, "src/modules/score.ts"));
      expect(server.order).toEqual([`send:${ViteErrorCodes.HMR_MODULE_CHANGED}`, "restart"]);
      expect(server.sent).toEqual([
        reload(
          ViteErrorCodes.HMR_MODULE_CHANGED,
          "src/modules/score.ts",
          `src/modules/score.ts ${verb}`,
        ),
      ]);
    },
  );

  it("gwen(): localModulesDir false does not watch src/modules", async () => {
    const { plugins, server } = await booted(
      "export default { modules: [], localModulesDir: false };\n",
    );
    await fire(plugins, server, "change", join(root, "src/modules/score.ts"));
    expect(server.order).toEqual([]);
    expect(server.sent).toEqual([]);
    await fire(plugins, server, "change", join(root, "gwen.config.ts"));
    expect(server.order).toEqual([`send:${ViteErrorCodes.HMR_CONFIG_CHANGED}`, "restart"]);
  });

  it("gwen(): a custom localModulesDir restarts for that folder only", async () => {
    const { plugins, server } = await booted(
      'export default { modules: [], localModulesDir: "custom/modules" };\n',
    );
    await fire(plugins, server, "change", join(root, "src/modules/score.ts"));
    expect(server.order).toEqual([]);
    const file = write("custom/modules/score.ts", MODULE_SOURCE);
    await fire(plugins, server, "change", file);
    expect(server.order).toEqual([`send:${ViteErrorCodes.HMR_MODULE_CHANGED}`, "restart"]);
    expect(server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_MODULE_CHANGED,
        "custom/modules/score.ts",
        "custom/modules/score.ts changed",
      ),
    ]);
  });

  it("a restart that fails is logged, not thrown", async () => {
    const { plugins, server } = await booted();
    server.restartFails = true;
    await fire(plugins, server, "change", join(root, "gwen.config.ts"));
    expect(server.logged.join("\n")).toContain("restart refused");
    expect(server.order).toEqual([`send:${ViteErrorCodes.HMR_CONFIG_CHANGED}`, "restart"]);
  });

  it.each([true, false])(
    "a plugin file and gwen.config.ts in one tick restart once, plugin first %s",
    async (pluginFirst) => {
      const { server } = await booted();
      const pluginFile = write("src/plugins/x.ts");
      const configFile = join(root, "gwen.config.ts");
      if (pluginFirst) server.watcher.emit("add", pluginFile);
      else server.watcher.emit("change", configFile);
      if (pluginFirst) server.watcher.emit("change", configFile);
      else server.watcher.emit("add", pluginFile);
      await settle();
      expect(server.order).toEqual([`send:${ViteErrorCodes.HMR_CONFIG_CHANGED}`, "restart"]);
      expect(server.sent).toEqual([
        reload(ViteErrorCodes.HMR_CONFIG_CHANGED, "gwen.config.ts", "gwen.config.ts changed"),
      ]);
    },
  );

  it("gwen.config.ts is left out of Vite's own update and another file is not", async () => {
    const { plugins, server } = await booted();
    const plugin = pluginNamed(plugins, "gwen");
    expect(typeof Reflect.get(plugin, "hotUpdate")).toBe("function");
    const update = Reflect.get(plugin, "hotUpdate");
    if (typeof update !== "function") return;
    const base = { server, modules: [], timestamp: 0, read: () => Promise.resolve("") };
    expect(
      await Reflect.apply(update, plugin, [{ ...base, file: join(root, "gwen.config.ts") }]),
    ).toEqual([]);
    expect(
      await Reflect.apply(update, plugin, [{ ...base, file: join(root, "src/game.ts") }]),
    ).toBeUndefined();
  });

  it("a real server: a gwen.config.ts change event sends the reason, then restarts", async () => {
    write("gwen.config.ts", "export default { engine: { maxEntities: 1000 } };\n");
    mkdirSync(join(root, "src"), { recursive: true });
    let server: ViteDevServer | undefined;
    try {
      server = await createServer({
        configFile: false,
        root,
        logLevel: "silent",
        appType: "custom",
        optimizeDeps: { noDiscovery: true },
        plugins: gwen(),
        server: { middlewareMode: true, hmr: false, fs: { strict: false }, watch: null },
      });
      expect(textOf(await server.pluginContainer.load(ENTRY_ID))).toContain('"maxEntities":1000');
      const order: string[] = [];
      let restarted: Promise<void> = Promise.resolve();
      const send = server.ws.send.bind(server.ws);
      server.ws.send = (payload: HotPayload) => {
        order.push(`send:${reloadCode(payload)}`);
        send(payload);
      };
      const restart = server.restart.bind(server);
      server.restart = (forceOptimize) => {
        order.push("restart");
        const pending = restart(forceOptimize);
        restarted = pending;
        return pending;
      };
      write("gwen.config.ts", "export default { engine: { maxEntities: 2000 } };\n");
      server.watcher.emit("change", join(root, "gwen.config.ts"));
      await settle();
      await restarted;
      expect(order).toEqual(["send:VITE:HMR_CONFIG_CHANGED", "restart"]);
      expect(textOf(await server.pluginContainer.load(ENTRY_ID))).toContain('"maxEntities":2000');
    } finally {
      await server?.close();
    }
  });
});

describe("a rebuilt WASM core", () => {
  const SPECIFIER = (variant: string): string => `@gwenjs/core/wasm/${variant}-dev/factory`;
  const VARIANTS = ["light", "physics2d", "physics3d"] as const;

  /** A fake `@gwenjs/core` install: one dev binary and one dev factory per variant. */
  function fakeCore(): Record<(typeof VARIANTS)[number], string> {
    const binary = (variant: string): string => {
      write(`node_modules/@gwenjs/core/wasm/${variant}-dev/gwen_core_factory.js`, "export {};\n");
      return write(`node_modules/@gwenjs/core/wasm/${variant}-dev/gwen_core_bg.wasm`, "a");
    };
    return {
      light: binary("light"),
      physics2d: binary("physics2d"),
      physics3d: binary("physics3d"),
    };
  }

  function resolvable(server: FakeServer): void {
    for (const name of VARIANTS) {
      server.resolves.set(
        SPECIFIER(name),
        join(root, `node_modules/@gwenjs/core/wasm/${name}-dev/gwen_core_factory.js`),
      );
    }
  }

  async function booted(
    variant: string,
    withCore = true,
  ): Promise<{ plugins: Plugin[]; server: FakeServer }> {
    write("gwen.config.ts", `export default { modules: [], engine: { variant: "${variant}" } };\n`);
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    if (withCore) resolvable(server);
    await serve(plugins, server);
    return { plugins, server };
  }

  const REBUILT = (variant: string, size: number): unknown =>
    reload(
      ViteErrorCodes.HMR_WASM_REBUILT,
      `node_modules/@gwenjs/core/wasm/${variant}-dev/gwen_core_bg.wasm`,
      `the ${variant} WASM core was rebuilt (gwen_core_bg.wasm, ${size} bytes)`,
    );

  async function closeServer(server: FakeServer): Promise<void> {
    const close: unknown = Reflect.get(server, "close");
    if (typeof close !== "function") throw new Error("server has no close");
    await Reflect.apply(close, server, []);
  }

  it.each(VARIANTS)(
    "watches only the binary next to the entry's %s factory, as one resolved path",
    async (variant) => {
      const binaries = fakeCore();
      const { server } = await booted(variant);
      expect(server.asked).toEqual([SPECIFIER(variant)]);
      expect(server.watcher.added).toEqual([binaries[variant]]);
    },
  );

  it.each(["change", "add"] as const)(
    "the %s event of the binary sends HMR_WASM_REBUILT and nothing else",
    async (event) => {
      const binaries = fakeCore();
      const { server } = await booted("light");
      writeFileSync(binaries.light, "bb");
      server.watcher.emit(event, binaries.light);
      await settle();
      expect(server.sent).toEqual([REBUILT("light", 2)]);
    },
  );

  it("a burst of events for the same bytes sends one message, a changed binary sends the next", async () => {
    const binaries = fakeCore();
    const { server } = await booted("light");
    writeFileSync(binaries.light, "bb");
    server.watcher.emit("change", binaries.light);
    server.watcher.emit("change", binaries.light);
    server.watcher.emit("add", binaries.light);
    await settle();
    server.watcher.emit("change", binaries.light);
    await settle();
    expect(server.sent).toEqual([REBUILT("light", 2)]);
    writeFileSync(binaries.light, "ccc");
    server.watcher.emit("change", binaries.light);
    await settle();
    expect(server.sent).toEqual([REBUILT("light", 2), REBUILT("light", 3)]);
  });

  it("an event for another binary sends nothing", async () => {
    const binaries = fakeCore();
    const { server } = await booted("light");
    writeFileSync(binaries.light, "bb");
    server.watcher.emit("change", binaries.physics2d);
    await settle();
    expect(server.sent).toEqual([]);
    server.watcher.emit("change", binaries.light);
    await settle();
    expect(server.sent).toEqual([REBUILT("light", 2)]);
  });

  it("closing the server removes its listener and its watched path, twice without error", async () => {
    const binaries = fakeCore();
    const { server } = await booted("light");
    const before = server.watcher.listenerCount("change");
    expect(server.watcher.added).toEqual([binaries.light]);
    await closeServer(server);
    await closeServer(server);
    expect(server.watcher.unwatched).toEqual([binaries.light]);
    expect(server.watcher.listenerCount("change")).toBeLessThan(before);
    writeFileSync(binaries.light, "bb");
    server.watcher.emit("change", binaries.light);
    await settle();
    expect(server.sent).toEqual([]);
  });

  it("a server closed while the binary is still resolving leaves no listener behind", async () => {
    const binaries = fakeCore();
    write("gwen.config.ts", 'export default { modules: [], engine: { variant: "light" } };\n');
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    resolvable(server);
    let open: () => void = () => {};
    server.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const asked = new Promise<void>((resolve) => {
      server.onAsked = resolve;
    });
    const starting = serve(plugins, server);
    await Promise.race([asked, starting]);
    expect(server.asked).toEqual([SPECIFIER("light")]);
    await closeServer(server);
    open();
    await starting;
    expect(server.watcher.listenerCount("change")).toBe(0);
    expect(server.watcher.added).toEqual([binaries.light]);
    expect(server.watcher.unwatched).toEqual([binaries.light]);
    writeFileSync(binaries.light, "bb");
    server.watcher.emit("change", binaries.light);
    await settle();
    expect(server.sent).toEqual([]);
  });

  it("a core that does not resolve, or has no binary, watches nothing and still reports a file list", async () => {
    fakeCore();
    const unresolved = await booted("light", false);
    expect(unresolved.server.asked).toEqual([SPECIFIER("light")]);
    expect(unresolved.server.watcher.added).toEqual([]);
    rmSync(join(root, "node_modules/@gwenjs/core/wasm/light-dev/gwen_core_bg.wasm"));
    const bare = await booted("light");
    expect(bare.server.asked).toEqual([SPECIFIER("light")]);
    expect(bare.server.watcher.added).toEqual([]);
    await fire(bare.plugins, bare.server, "add", write("src/plugins/audio.ts"));
    expect(bare.server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_FILE_LIST_CHANGED,
        "src/plugins/audio.ts",
        "src/plugins/audio.ts was added",
      ),
    ]);
  });

  it("a change and an add while the binary is gone send nothing, then one write reports it", async () => {
    const binaries = fakeCore();
    const { server } = await booted("light");
    rmSync(binaries.light);
    const ran = (event: "change" | "add"): boolean => {
      try {
        server.watcher.emit(event, binaries.light);
        return true;
      } catch {
        return false;
      }
    };
    expect(ran("change")).toBe(true);
    expect(ran("add")).toBe(true);
    await settle();
    expect(server.sent).toEqual([]);
    writeFileSync(binaries.light, "bb");
    expect(ran("change")).toBe(true);
    await settle();
    expect(server.sent).toEqual([REBUILT("light", 2)]);
  });

  it("a core whose resolution throws keeps the dev server up and still reports a file list", async () => {
    write("gwen.config.ts", 'export default { modules: [], engine: { variant: "light" } };\n');
    const plugins = flatPlugins(gwen());
    const server = new FakeServer(root);
    server.failure = new Error("./wasm/light-dev/factory is not exported");
    await expect(serve(plugins, server)).resolves.toBeUndefined();
    expect(server.watcher.added).toEqual([]);
    expect(server.asked).toEqual([SPECIFIER("light")]);
    await fire(plugins, server, "add", write("src/plugins/audio.ts"));
    expect(server.sent).toEqual([
      reload(
        ViteErrorCodes.HMR_FILE_LIST_CHANGED,
        "src/plugins/audio.ts",
        "src/plugins/audio.ts was added",
      ),
    ]);
  });

  it("the server of a restart reports a rebuilt binary and the closed one sends nothing", async () => {
    const binaries = fakeCore();
    write("gwen.config.ts", 'export default { modules: [], engine: { variant: "light" } };\n');
    const plugins = flatPlugins(gwen());
    const first = new FakeServer(root);
    const second = new FakeServer(root);
    resolvable(first);
    resolvable(second);
    await serve(plugins, first);
    await serve(plugins, second);
    await closeServer(first);
    writeFileSync(binaries.light, "bb");
    first.watcher.emit("change", binaries.light);
    second.watcher.emit("change", binaries.light);
    await settle();
    expect(first.sent).toEqual([]);
    expect(second.sent).toEqual([REBUILT("light", 2)]);
  });
});

describe("a rebuilt WASM core on a real server", () => {
  const BINARY = fileURLToPath(
    new URL("../../core/wasm/light-dev/gwen_core_bg.wasm", import.meta.url),
  );
  const FIXTURE = fileURLToPath(new URL("./fixtures/pipeline-app/", import.meta.url));

  it("a real server resolves the dev factory of the core, watches its binary and reports it", async () => {
    const before = statSync(BINARY);
    const added: string[] = [];
    let server: ViteDevServer | undefined;
    try {
      server = await createServer({
        configFile: false,
        root: FIXTURE,
        logLevel: "silent",
        appType: "custom",
        optimizeDeps: { noDiscovery: true },
        plugins: [
          {
            name: "test:spy",
            enforce: "pre",
            configureServer(spied) {
              const add = spied.watcher.add.bind(spied.watcher);
              spied.watcher.add = (paths) => {
                if (typeof paths === "string") added.push(paths);
                return add(paths);
              };
            },
          },
          gwen(),
        ],
        server: { middlewareMode: true, hmr: false, fs: { strict: false }, watch: null },
      });
      expect(added.filter((file) => file.endsWith(".wasm"))).toEqual([realpathSync(BINARY)]);
      const sent: unknown[] = [];
      server.ws.send = (payload: HotPayload) => {
        sent.push(payload);
      };
      utimesSync(BINARY, before.atime, new Date(before.mtimeMs + 5000));
      server.watcher.emit("change", realpathSync(BINARY));
      await settle();
      expect(sent).toEqual([
        reload(
          ViteErrorCodes.HMR_WASM_REBUILT,
          realpathSync(BINARY),
          `the light WASM core was rebuilt (gwen_core_bg.wasm, ${before.size} bytes)`,
        ),
      ]);
    } finally {
      utimesSync(BINARY, before.atime, before.mtime);
      await server?.close();
    }
  });
});
