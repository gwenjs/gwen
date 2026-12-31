/** @file The folder of the game, of `gwen.config.ts`: `vite.root` does not move `src` nor `.gwen`. */
import fs from "node:fs";
import path from "node:path";
import { searchForWorkspaceRoot, type Plugin } from "vite";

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

/** True when `root`, the root of Vite, is another folder than the game, links followed. */
export function movedRoot(root: string, folder: string): boolean {
  return gameFolder(path.resolve(root)) !== gameFolder(folder);
}

/** The folders of the config that GWEN reads beside `src`. */
interface GameDirs {
  readonly localPluginsDir?: string | false | undefined;
  readonly localModulesDir?: string | false | undefined;
}

/**
 * With a moved root, the dev server watches what GWEN reads in the folder of the game, and serves
 * that folder beside the default of Vite. A `server.fs.allow` the game wrote stays as it is.
 */
export function movedRootPlugin(folder: () => string, dirs: () => GameDirs | undefined): Plugin {
  return {
    name: "gwen:moved-root",
    config: {
      // `post`: every config is merged, the list the game wrote is there.
      order: "post",
      handler(config) {
        const root = path.resolve(config.root ?? process.cwd());
        if (!movedRoot(root, folder()) || config.server?.fs?.allow !== undefined) return null;
        const vite = gameFolder(root, config.resolve?.preserveSymlinks);
        return { server: { fs: { allow: [searchForWorkspaceRoot(vite), folder()] } } };
      },
    },
    configureServer({ config, watcher }) {
      if (!movedRoot(config.root, folder())) return;
      const { localPluginsDir = "src/plugins", localModulesDir = "src/modules" } = dirs() ?? {};
      const read = ["gwen.config.ts", "src", localPluginsDir, localModulesDir].flatMap((entry) =>
        entry === false ? [] : [path.resolve(folder(), entry)],
      );
      // A folder that is not there is not given: the watcher would watch its parent for it.
      watcher.add(read.filter((entry) => fs.existsSync(entry)));
    },
  };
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
