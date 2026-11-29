/** The dev server reports every reload it decides. An edit inside a folder is left to Vite. */
import { EventEmitter } from "node:events";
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
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateScenesDts } from "@gwenjs/app";
import { resolveConfig, type Plugin } from "vite";
import { ViteErrorCodes } from "../src/error-codes.js";
import { gwen } from "../src/index.js";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { flatPlugins } from "./hmr-helpers.js";

type WatchEvent = "change" | "add" | "unlink";

/** Everything the fake server records, in call order. */
type Call =
  | { kind: "send"; payload: unknown }
  | { kind: "invalidate"; id: string }
  | { kind: "log"; level: "info" | "warn" | "error"; message: string };

class FakeWatcher extends EventEmitter {
  add(): this {
    return this;
  }
}

class FakeServer {
  readonly calls: Call[] = [];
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
