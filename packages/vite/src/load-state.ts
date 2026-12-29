/**
 * @file What a restart takes over (#2139). Vite builds the new server while the old one runs, and
 * keeps the old one when that fails (`server restart failed`): what serves a request changes only
 * once the new server has passed every `configureServer`.
 */
import type { Plugin, ViteDevServer } from "vite";
import { bindServerDisposal } from "./hmr/server.js";

export interface Swap {
  /** Runs `take` now, or at the swap while a server runs. */
  take(take: () => void): void;
  /** Runs `write` now, and again at the swap if takes wait for it: `buildStart` can run early. */
  again(write: () => void): void;
}

/** No server to keep: a sub-plugin on its own, as in `gwenVitePlugin()`. */
export const NOW: Swap = { take: (take) => take(), again: (write) => write() };

export interface LoadSwap extends Swap {
  /** A new load: what a refused one left waiting is dropped. */
  drop(): void;
  /** The function `configureServer` returns: Vite calls it once every `configureServer` passed. */
  passed(server: ViteDevServer): () => void;
}

export function createLoadSwap(): LoadSwap {
  let running: ViteDevServer | undefined;
  let waiting: Array<() => void> = [];
  return {
    take(take) {
      if (running === undefined) take();
      else waiting.push(take);
    },
    again(write) {
      write();
      if (waiting.length > 0) waiting.push(write);
    },
    drop() {
      waiting = [];
    },
    passed(server) {
      // A closed server is not an old one: the next load, a build too, takes its state at once.
      bindServerDisposal(server, (disposer) => {
        disposer.add(() => {
          if (running === server) running = undefined;
        });
      });
      return () => {
        running = server;
        for (const take of waiting.splice(0)) take();
        // A file asked before the swap was transformed with the old state.
        for (const { moduleGraph } of Object.values(server.environments)) {
          moduleGraph.invalidateAll();
        }
      };
    },
  };
}

/** `plugin` whose `configResolved` waits for the swap: what it reads there serves requests. */
export function resolvedAtSwap<Api>(plugin: Plugin<Api>, swap: Swap): Plugin<Api> {
  const hook = plugin.configResolved;
  if (typeof hook !== "function") return plugin;
  return {
    ...plugin,
    configResolved(config) {
      swap.take(() => void hook.call(this, config));
    },
  };
}

/** `plugin` whose synchronous `buildStart`, when it runs before the swap, runs again at it. */
export function startedAgain<Api>(plugin: Plugin<Api>, swap: Swap): Plugin<Api> {
  const hook = plugin.buildStart;
  if (typeof hook !== "function") return plugin;
  return {
    ...plugin,
    buildStart(options) {
      swap.again(() => void hook.call(this, options));
    },
  };
}
