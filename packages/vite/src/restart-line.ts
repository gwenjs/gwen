/**
 * @file The line of a reload of `gwen dev` for the saved files that Node holds at their old version:
 * only a new process reads them.
 */
import * as path from "node:path";
import type { ConfigEnv, ViteDevServer } from "vite";
import { changedSinceRead } from "@gwenjs/app/resolve";
import { gameFolder } from "./game-root.js";
import { bindServerDisposal } from "./hmr/server.js";

/** Each game that a dev server of this process loaded, with that server while it runs. */
const games = new Map<string, ViteDevServer | undefined>();

const NAMED = 3;

/** One warning in the log of `server` for all the files. `failed`: the config is never named. */
function say(root: string, server: ViteDevServer, failed: boolean): void {
  const names = changedSinceRead()
    .map((file) => path.relative(root, file).replaceAll("\\", "/"))
    .filter((name) => !failed || !name.startsWith("gwen.config."))
    .sort();
  if (names.length === 0) return;
  const more = names.length - NAMED;
  const shown = `${names.slice(0, NAMED).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  const them = names.length > 1 ? "them" : "it";
  server.config.logger.warn(`[gwen-vite] ${shown} changed: restart \`gwen dev\` to read ${them}.`);
}

/**
 * Called by `configureServer`, and gives `server` back. The load of a game that a dev server of this
 * process already loaded is a reload, whether `gwen()` is the same or a new one.
 */
export function sayRestartLine(folder: string, server: ViteDevServer): ViteDevServer {
  const root = gameFolder(folder);
  if (games.has(root)) say(root, server, false);
  games.set(root, server);
  bindServerDisposal(server, (disposer) => {
    disposer.add(() => {
      if (games.get(root) === server) games.set(root, undefined);
    });
  });
  return server;
}

/** The `config` hook of `gwen()`. */
type Config<Resolved> = (userConfig: { root?: string }, env?: ConfigEnv) => Promise<Resolved>;

/**
 * `config` that says the line when it fails, in its load or after it, in the extender of a kit. A
 * refused reload keeps the server that runs: its log says it, as an old file can be why.
 */
export function sayOnRefusal<Resolved>(config: Config<Resolved>): Config<Resolved> {
  return (userConfig, env) =>
    config(userConfig, env).catch((error: unknown) => {
      const root = gameFolder(path.resolve(userConfig.root ?? process.cwd()));
      const running = games.get(root);
      if (running) say(root, running, true);
      throw error;
    });
}
