/**
 * @file The folder of the game: the one `gwen()` loads `gwen.config.ts` from. `vite.root` of that
 * config moves the root of Vite (the page, `public`, addresses in `/…`), not `src` nor `.gwen`.
 */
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

/** The folder of the game. The root of Vite without `gwen()`: there is no `gwen.config.ts`. */
export function gameRoot(config: {
  readonly root: string;
  readonly plugins?: readonly Plugin[];
}): string {
  const api: unknown = config.plugins?.find((plugin) => plugin.name === "gwen")?.api;
  return hasGameRoot(api) ? api.gameRoot() : config.root;
}

/**
 * `plugin` whose `configResolved` reads the folder of the game as `config.root`: the transform
 * pipeline names a default actor by its path from there, and follows the barrels under it.
 */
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
