import { existsSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ViteDevServer } from "vite";
import { ViteErrorCodes } from "../errors.generated.js";
import { followFirstScan } from "./first-scan.js";
import type { GwenHmrReload } from "./runtime.js";

const RELOAD_EVENT = "gwen:hmr-reload";

type SendServer = Pick<ViteDevServer, "ws" | "config">;
type WatchServer = Pick<ViteDevServer, "ws" | "config" | "watcher" | "moduleGraph">;

interface Queue {
  pending: GwenHmrReload | undefined;
  after: (() => void) | undefined;
}

const queues = new WeakMap<object, Queue>();

export function queueReload(server: SendServer, reload: GwenHmrReload, after?: () => void): void {
  const queue = queues.get(server) ?? { pending: undefined, after: undefined };
  queues.set(server, queue);
  const scheduled = queue.pending !== undefined;
  // A restart replaces a queued non-restart reason. Two restarts: the first wins.
  if (scheduled && (queue.after !== undefined || after === undefined)) return;
  queue.pending = reload;
  queue.after = after;
  if (scheduled) return;
  queueMicrotask(() => {
    const { pending, after: next } = queue;
    queue.pending = undefined;
    queue.after = undefined;
    if (pending === undefined) return;
    server.ws.send({ type: "custom", event: RELOAD_EVENT, data: pending });
    next?.();
  });
}

/** Runs after the reload event. A rejected restart is logged, never thrown. */
export function restartAfter(server: SendServer & Pick<ViteDevServer, "restart">): () => void {
  return () => {
    server.restart().catch((caught: unknown) => {
      const message = caught instanceof Error ? caught.message : String(caught);
      server.config.logger.error(`[GWEN HMR] server restart failed: ${message}`);
    });
  };
}

export function shownPath(root: string, file: string): string {
  const inside = relative(root, file);
  return (inside.startsWith("..") || isAbsolute(inside) ? file : inside).split(sep).join("/");
}

export function underDir(dir: string, file: string): boolean {
  const base = resolve(dir);
  const target = resolve(file);
  return target === base || target.startsWith(base + sep);
}

export interface Disposer {
  add(off: () => void): void;
  run(): void;
}

function createDisposer(): Disposer {
  const offs: Array<() => void> = [];
  let released = false;
  return {
    add(off) {
      if (released) {
        off();
        return;
      }
      offs.push(off);
    },
    run() {
      if (released) return;
      released = true;
      for (const off of offs.splice(0)) off();
    },
  };
}

const serverDisposers = new WeakMap<object, Disposer>();

export function bindServerDisposal(
  server: { close?: (() => Promise<void> | void) | undefined },
  register: (disposer: Disposer) => void,
): void {
  const found = serverDisposers.get(server);
  if (found !== undefined) {
    register(found);
    return;
  }
  const created = createDisposer();
  serverDisposers.set(server, created);
  const previous = server.close;
  let released = false;
  server.close = () => {
    if (!released) {
      released = true;
      created.run();
    }
    if (typeof previous !== "function") return Promise.resolve();
    return Promise.resolve(previous.call(server));
  };
  register(created);
}

type FileEvent = "add" | "unlink";
export function listen(
  server: Pick<ViteDevServer, "watcher">,
  names: readonly (FileEvent | "change")[],
  onEvent: (event: FileEvent | "change", file: string) => void,
): () => void {
  const handlers = names.map((name) => {
    const handler = (file: string): void => onEvent(name, file);
    server.watcher.on(name, handler);
    return { name, handler };
  });
  return () => {
    for (const { name, handler } of handlers) server.watcher.off(name, handler);
  };
}

export function watchFileList(
  server: WatchServer,
  /** `flat`: no sub-folder, and a file saved during the first scan is told as a `change`. */
  spec: { dir: () => string | false; virtual: string; flat?: boolean },
): () => void {
  // The watcher and the first comparisons can both tell an event. And the first read of the
  // watcher drops a file given to it meanwhile: a file told as added that is there was not removed.
  const last = new Map<string, string>();
  const off = listen(server, ["add", "unlink"], (event, file) => {
    const dir = spec.dir();
    if (dir === false || !underDir(dir, file) || last.get(file) === event) return;
    if (event === "unlink" && last.get(file) === "add" && existsSync(file)) return;
    last.set(file, event);
    const mod = server.moduleGraph.getModuleById(spec.virtual);
    if (mod !== undefined && mod !== null) server.moduleGraph.invalidateModule(mod);
    const shown = shownPath(server.config.root, file);
    queueReload(server, {
      code: ViteErrorCodes.HMR_FILE_LIST_CHANGED,
      file: shown,
      reason: `${shown} was ${event === "add" ? "added" : "removed"}`,
    });
  });
  // After the listener: what the comparisons send reaches it.
  const stop = followFirstScan(server, spec);
  return () => {
    off();
    stop();
  };
}

const VERB = { change: "changed", add: "was added", unlink: "was removed" } as const;

/** Sends one reload for a matching file, then restarts the dev server. */
export function watchRestart(
  server: WatchServer & Pick<ViteDevServer, "restart">,
  spec: {
    match: (file: string) => boolean;
    code: typeof ViteErrorCodes.HMR_MODULE_CHANGED | typeof ViteErrorCodes.HMR_CONFIG_CHANGED;
  },
): () => void {
  return listen(server, ["change", "add", "unlink"], (event, file) => {
    if (!spec.match(file)) return;
    const shown = shownPath(server.config.root, file);
    queueReload(
      server,
      { code: spec.code, file: shown, reason: `${shown} ${VERB[event]}` },
      restartAfter(server),
    );
  });
}
