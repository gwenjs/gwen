/**
 * A real dev server (`createServer` of tests/isolated-server.ts, middleware mode, `watch: null`, HMR on)
 * with a probe plugin that records what the HMR tests read: the payloads of `ws.send`, the watcher's
 * `add` and `unwatch`, `invalidateModule` and `restart`.
 * `FakeServer` keeps the shape the tests were written against: it is built from a root before the
 * server exists, its controls (`restartFails`, `gate`, `failure`, `resolves`) are read at call time,
 * and `serve` boots the real server on it.
 */
import {
  createLogger,
  type DevEnvironment,
  type HotPayload,
  type Plugin,
  type ServerHook,
  type ViteDevServer,
} from "vite";
import { createServer, withoutPrebundle } from "./isolated-server.js";

export type WatchEvent = "change" | "add" | "unlink";

/** Everything the probe records, in call order. */
type Call =
  | { kind: "send"; payload: unknown }
  | { kind: "invalidate"; id: string }
  | { kind: "log"; level: "info" | "warn" | "error"; message: string }
  | { kind: "restart" };

/** The `code` of a `gwen:hmr-reload` payload, or "" when the payload has none. */
export function reloadCode(payload: unknown): string {
  if (typeof payload !== "object" || payload === null) return "";
  if (!("data" in payload)) return "";
  const data = payload.data;
  if (typeof data !== "object" || data === null) return "";
  if (!("code" in data)) return "";
  return typeof data.code === "string" ? data.code : "";
}

/** Lets every queued microtask and the I/O callbacks of this turn run. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
}

/** The watcher of the real server, seen through what the probe recorded. */
class WatcherView {
  readonly added: string[] = [];
  readonly unwatched: string[] = [];
  /** Vite's own listeners, counted when the probe ran: only the plugins' ones are reported. */
  readonly vite = new Map<string, number>();
  constructor(private readonly owner: FakeServer) {}

  emit(event: WatchEvent, file: string): boolean {
    this.owner.hotStarted();
    return this.owner.live.watcher.emit(event, file);
  }

  /**
   * Calls the listeners of `emit` in order and waits for what they return, then for Vite to finish the
   * hot update of every file emitted so far. Since Vite 8.4 its own listeners return nothing: they run
   * `watchChange`, then the hot update, and send the payloads when they are done. The end of that work
   * is the return of `server.hotUpdateEnvironments`, which the probe wraps.
   */
  async emitAndWait(event: WatchEvent, file: string): Promise<void> {
    this.owner.hotStarted();
    const pending: unknown[] = [];
    for (const listener of this.owner.live.watcher.listeners(event)) pending.push(listener(file));
    await Promise.all(pending);
    await this.owner.hotIdle();
  }

  listenerCount(event: WatchEvent): number {
    const own = this.owner.live.watcher.listenerCount(event) - (this.vite.get(event) ?? 0);
    return Math.max(0, own);
  }
}

/** The WASM factories the tests make resolvable: the probe answers these specifiers only. */
const FACTORY_PREFIX = "@gwenjs/core/wasm/";

/** Virtual modules of the discovered folders: loaded once, so the module graph holds them. */
const FOLDER_VIRTUALS = [
  "virtual:gwen/actors",
  "virtual:gwen/layouts",
  "virtual:gwen/local-plugins",
] as const;

const opened = new Set<FakeServer>();

/** Closes every server a test opened. Call it from `afterEach`, before the root is removed. */
export async function closeOpenServers(): Promise<void> {
  const servers = [...opened];
  opened.clear();
  for (const server of servers) {
    await server.close();
    await Promise.all(server.closing);
  }
}

export class FakeServer {
  readonly calls: Call[] = [];
  /** When true, `restart()` rejects with `restart refused`. It does not restart the real server. */
  restartFails = false;
  readonly watcher = new WatcherView(this);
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
  /** True while the probe loads the virtual modules: Vite's own `watcher.add` calls are not recorded. */
  warming = false;
  private server: ViteDevServer | undefined;
  /** Watcher events emitted through the view, and hot updates Vite finished, to tell when Vite is idle. */
  private hotStartedCount = 0;
  private hotEndedCount = 0;
  private hotWaiters: Array<() => void> = [];

  constructor(readonly root: string) {}

  /** One watcher event was emitted: Vite's listener starts one hot update for it. */
  hotStarted(): void {
    this.hotStartedCount += 1;
  }

  /** One hot update of Vite ended: its payloads, if any, are sent. */
  hotEnded(): void {
    this.hotEndedCount += 1;
    for (const wake of this.hotWaiters.splice(0)) wake();
  }

  /** Resolves when Vite has finished the hot update of every event emitted so far. */
  async hotIdle(): Promise<void> {
    while (this.hotEndedCount < this.hotStartedCount) {
      await new Promise<void>((resolve) => this.hotWaiters.push(resolve));
    }
  }

  /** The real server. It exists once the probe's `configureServer` has run. */
  get live(): ViteDevServer {
    if (this.server === undefined) throw new Error("the dev server is not created yet");
    return this.server;
  }

  get booted(): boolean {
    return this.server !== undefined;
  }

  /** What Vite passes as `this` to a `configureServer` hook, kept to call the hooks again. */
  context: ThisParameterType<ServerHook> | undefined;

  adopt(server: ViteDevServer, context: ThisParameterType<ServerHook>): void {
    this.server = server;
    this.context = context;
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
      if (call.kind === "send") out.push(`send:${reloadCode(call.payload)}`);
      else if (call.kind === "restart") out.push("restart");
    }
    return out;
  }

  /** Every `close()` of the real server, still pending or not: the teardown awaits them. */
  readonly closing: Promise<void>[] = [];

  /**
   * Vite's `close()` waits for the plugin hooks still running, so a `resolveId` held by `gate` holds it
   * too. The plugins' own disposal has run by then: a held close returns after one `settle()` turn.
   */
  close(): Promise<void> {
    const closing = this.live.close();
    this.closing.push(closing);
    return this.gate === undefined ? closing : Promise.race([closing, settle()]);
  }
}

/** The probe: `pre`, so it records before `gwen()` acts and holds the server while `createServer` waits. */
function probeOf(controls: FakeServer): Plugin {
  return {
    name: "test:probe",
    enforce: "pre",
    config() {
      return {
        server: {
          // Vite calls it once the hot update of a file is done: `fire` waits for this return.
          hotUpdateEnvironments: async (
            live,
            hmr: (environment: DevEnvironment) => Promise<void>,
          ) => {
            try {
              await Promise.all(
                Object.values(live.environments).map((environment) => hmr(environment)),
              );
            } finally {
              controls.hotEnded();
            }
          },
        },
      };
    },
    async resolveId(source) {
      if (!source.startsWith(FACTORY_PREFIX)) return null;
      controls.asked.push(source);
      controls.onAsked();
      await controls.gate;
      if (controls.failure !== undefined) throw controls.failure;
      const id = controls.resolves.get(source);
      return id === undefined ? null : { id };
    },
    configureServer(server) {
      controls.adopt(server, this);
      for (const event of ["add", "change", "unlink"]) {
        controls.watcher.vite.set(event, server.watcher.listenerCount(event));
      }
      const add = server.watcher.add.bind(server.watcher);
      server.watcher.add = (paths) => {
        if (typeof paths === "string" && !controls.warming) controls.watcher.added.push(paths);
        return add(paths);
      };
      const unwatch = server.watcher.unwatch.bind(server.watcher);
      server.watcher.unwatch = (paths) => {
        if (typeof paths === "string") controls.watcher.unwatched.push(paths);
        return unwatch(paths);
      };
      // Vite 8: `server.ws` is the client environment's channel, so Vite's own payloads land here too.
      const send = server.ws.send.bind(server.ws);
      server.ws.send = (payload: HotPayload) => {
        controls.calls.push({ kind: "send", payload });
        send(payload);
      };
      const invalidate = server.moduleGraph.invalidateModule.bind(server.moduleGraph);
      server.moduleGraph.invalidateModule = (mod, ...rest) => {
        if (mod.id !== null) controls.calls.push({ kind: "invalidate", id: mod.id });
        invalidate(mod, ...rest);
      };
      // The restart is recorded and answered, never run: the server under test stays the one that sends.
      server.restart = () => {
        controls.calls.push({ kind: "restart" });
        if (controls.restartFails) return Promise.reject(new Error("restart refused"));
        return Promise.resolve();
      };
    },
  };
}

/** Starts the real server on `controls`, with the given plugins between the probe and the cache guard. */
export async function openServer(
  root: string,
  plugins: readonly Plugin[],
  controls: FakeServer,
): Promise<ViteDevServer> {
  const customLogger = createLogger("silent");
  for (const level of ["info", "warn", "error"] as const) {
    customLogger[level] = (message) => {
      controls.calls.push({ kind: "log", level, message });
    };
  }
  opened.add(controls);
  const server = await createServer({
    configFile: false,
    root,
    customLogger,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    plugins: [probeOf(controls), ...plugins, withoutPrebundle()],
    server: { middlewareMode: true, fs: { strict: false }, watch: null },
  });
  controls.warming = true;
  try {
    for (const id of FOLDER_VIRTUALS) {
      // A plugin set without that folder, or a server closed meanwhile, has nothing to load.
      try {
        await server.environments.client.transformRequest(id);
      } catch {
        continue;
      }
    }
  } finally {
    controls.warming = false;
  }
  return server;
}

/**
 * Boots the real server on `controls`. On a server that was already booted (and maybe closed), it
 * runs the `configureServer` hooks of `plugins` again: a hot reload of the plugin registers on it.
 */
export async function serve(plugins: readonly Plugin[], controls: FakeServer): Promise<void> {
  if (!controls.booted) {
    await openServer(controls.root, plugins, controls);
    return;
  }
  for (const plugin of plugins) {
    const hook = plugin.configureServer;
    if (typeof hook === "function" && controls.context !== undefined) {
      await hook.call(controls.context, controls.live);
    }
  }
}

/** Vite 8: an update reaches `handleHotUpdate` AND the watcher; add and unlink reach the watcher only. */
export async function fire(
  _plugins: readonly Plugin[],
  server: FakeServer,
  event: WatchEvent,
  file: string,
): Promise<void> {
  await server.watcher.emitAndWait(event, file);
}
