/** @file The folder of the game, of `gwen.config.ts`: `vite.root` does not move `src` nor `.gwen`. */
import fs from "node:fs";
import type { Plugin } from "vite";

/** What the `api` of the `gwen` plugin gives. */
export interface GameRootApi {
  gameRoot(): string;
}

function hasGameRoot(api: unknown): api is GameRootApi {
  return (
    typeof api === "object" &&
    api !== null &&
    "gameRoot" in api &&
    typeof api.gameRoot === "function"
  );
}

/** `folder` as Vite reads its `root`: links followed unless `preserveSymlinks`, as in module ids. */
export function gameFolder(folder: string, preserveSymlinks = false): string {
  return preserveSymlinks || !fs.existsSync(folder) ? folder : fs.realpathSync.native(folder);
}

/** The folder of the game. The root of Vite without `gwen()`: there is no `gwen.config.ts`. */
export function gameRoot(config: {
  readonly root: string;
  readonly plugins?: readonly Plugin[];
}): string {
  const api: unknown = config.plugins?.find((plugin) => plugin.name === "gwen")?.api;
  return hasGameRoot(api) ? api.gameRoot() : config.root;
}

/** `plugin` given the folder of the game as `config.root`: the pipeline names actors from it. */
export function atGameRoot<Api>(plugin: Plugin<Api>): Plugin<Api> {
  const hook = plugin.configResolved;
  if (typeof hook !== "function") return plugin;
  return {
    ...plugin,
    configResolved(config) {
      return hook.call(this, { ...config, root: gameRoot(config) });
    },
  };
}
