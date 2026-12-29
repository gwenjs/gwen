/**
 * @file What a restart takes over (#2139). Vite builds the new server while the old one runs, and
 * keeps the old one when that fails (`server restart failed`): what serves a request changes only
 * once the new server has passed every `configureServer`.
 */
import type { ViteDevServer } from "vite";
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
      };
    },
  };
}
