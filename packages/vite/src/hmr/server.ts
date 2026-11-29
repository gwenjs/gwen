import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ViteDevServer } from "vite";
import { ViteErrorCodes } from "../error-codes.js";
import type { GwenHmrReload } from "./runtime.js";

const RELOAD_EVENT = "gwen:hmr-reload";

type SendServer = Pick<ViteDevServer, "ws" | "config">;
type WatchServer = Pick<ViteDevServer, "ws" | "config" | "watcher" | "moduleGraph">;

interface Queue {
  pending: GwenHmrReload | undefined;
}

const queues = new WeakMap<object, Queue>();

export function queueReload(server: SendServer, reload: GwenHmrReload): void {
  const queue = queues.get(server) ?? { pending: undefined };
  queues.set(server, queue);
  if (queue.pending !== undefined) return;
  queue.pending = reload;
  queueMicrotask(() => {
    const pending = queue.pending;
    queue.pending = undefined;
    if (pending === undefined) return;
    server.ws.send({ type: "custom", event: RELOAD_EVENT, data: pending });
  });
}

export function shownPath(root: string, file: string): string {
  const inside = relative(root, file);
  return (inside.startsWith("..") || isAbsolute(inside) ? file : inside).split(sep).join("/");
}

function underDir(dir: string, file: string): boolean {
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
  spec: { dir: () => string | false; virtual: string },
): () => void {
  return listen(server, ["add", "unlink"], (event, file) => {
    const dir = spec.dir();
    if (dir === false || !underDir(dir, file)) return;
    const mod = server.moduleGraph.getModuleById(spec.virtual);
    if (mod !== undefined && mod !== null) server.moduleGraph.invalidateModule(mod);
    const shown = shownPath(server.config.root, file);
    queueReload(server, {
      code: ViteErrorCodes.HMR_FILE_LIST_CHANGED,
      file: shown,
      reason: `${shown} was ${event === "add" ? "added" : "removed"}`,
    });
  });
}
