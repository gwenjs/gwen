/**
 * The Vite plugins a project adds: `vite.plugins` of `gwen.config.ts`, `kit.addVitePlugin()` and
 * `kit.extendViteConfig()`. Vite flattens and sorts its plugin list before any `config` hook runs,
 * so the last item of `gwen()` is a thenable: Vite awaits it at each resolution, restarts included.
 */
import fs from "node:fs";
import * as path from "node:path";
import { GwenConfigLoadError } from "@gwenjs/app/resolve";
import { GwenError } from "@gwenjs/schema";
import type { ViteUserConfig } from "@gwenjs/kit";
import type { Logger, Plugin, PluginOption } from "vite";
import { ViteErrorCodes } from "./errors.generated.js";

export interface RootOption {
  /**
   * Folder of the `gwen.config.ts` whose Vite plugins run. Vite reads its plugin list before it
   * gives its `root`: set this when the current folder is not the Vite root.
   *
   * @default process.cwd()
   */
  root?: string;
}

/** What the list read, kept until the `config` hook of the same resolution. */
interface Listed {
  readonly folder: string;
  /** Absent when the folder has no `gwen.config` file. */
  readonly config: ViteUserConfig | undefined;
  /** Decided when the list is read: the next load empties the array of the modules' plugins. */
  readonly adds: boolean;
}

export interface ProjectPlugins {
  /** The last item of `gwen()`. */
  readonly item: Plugin & PromiseLike<PluginOption[]>;
  /** The config the list already resolved for `root`, `undefined` when `root` must be loaded. */
  reuse(root: string): ViteUserConfig | undefined;
  /**
   * Takes the plugins out of a resolved config: Vite reads them from the list only.
   * Throws `VITE:PROJECT_ROOT_MISMATCH` when the list is of another folder and `root` adds one.
   */
  take(root: string, resolved: ViteUserConfig): ViteUserConfig;
  /** Logs that the list and Vite's root are two folders, when only the list's folder adds a plugin. */
  report(logger: Pick<Logger, "warn">): void;
}

/** True when `error` says that the folder holds no `gwen.config` file: no file and no cause. */
export function isMissingConfig(error: unknown): boolean {
  return (
    error instanceof GwenConfigLoadError && error.configFile === undefined && error.cause === null
  );
}

// boundary: `vite.plugins` is user code in an untyped record, given to Vite as written
function isPluginOption(value: unknown): value is PluginOption {
  return typeof value === "object" || value === false;
}

function addsPlugin(option: PluginOption | readonly PluginOption[]): boolean {
  return Array.isArray(option) ? option.some(addsPlugin) : Boolean(option);
}

function realFolder(folder: string): string {
  const resolved = path.resolve(folder);
  return fs.existsSync(resolved) ? fs.realpathSync.native(resolved) : resolved;
}

/**
 * The one decision on a list read from another folder than Vite's `root`: an error when a plugin of
 * `root` would be lost, else a warning when the list holds one.
 */
function rootMismatch(
  listed: Listed,
  root: string,
  plugins: readonly PluginOption[],
): string | undefined {
  if (realFolder(listed.folder) === realFolder(root)) return undefined;
  const lost = addsPlugin(plugins);
  if (!lost && !listed.adds) return undefined;
  const vite = path.resolve(root);
  const what = `The Vite plugins were read from ${listed.folder}, not from the Vite root ${vite}: the plugins added in ${vite} do not run. Write gwen({ root: "${vite}" }).`;
  if (lost) throw new GwenError(ViteErrorCodes.PROJECT_ROOT_MISMATCH, what);
  return `[gwen-vite] ${what}`;
}

export function createProjectPlugins(options: {
  readonly root: string | undefined;
  /** Runs the `config` hook on `root`, which calls {@link ProjectPlugins.take}. */
  readonly load: (root: string) => Promise<ViteUserConfig>;
}): ProjectPlugins {
  let listed: Listed | undefined;
  /** The list of the running resolution, when the hook has to load again. */
  let other: Listed | undefined;
  let added: PluginOption[] = [];
  let warning: string | undefined;

  async function list(): Promise<PluginOption[]> {
    const folder = path.resolve(options.root ?? process.cwd());
    listed = undefined;
    added = [];
    let config: ViteUserConfig | undefined;
    try {
      config = await options.load(folder);
    } catch (error) {
      if (!isMissingConfig(error)) throw error;
    }
    listed = { folder, config, adds: addsPlugin(added) };
    return added;
  }

  return {
    item: {
      name: "gwen:project-plugins",
      // On purpose, against `unicorn/no-thenable`: a promise would be read once, and a restart
      // would keep the plugins of the first load.
      then(onFulfilled, onRejected) {
        return list().then(onFulfilled, onRejected);
      },
    },
    reuse(root) {
      const read = listed;
      listed = undefined;
      warning = undefined;
      const same = read !== undefined && realFolder(read.folder) === realFolder(root);
      other = same ? undefined : read;
      return same ? read.config : undefined;
    },
    take(root, { plugins, ...config }) {
      added = isPluginOption(plugins) ? [plugins] : [];
      warning = other === undefined ? undefined : rootMismatch(other, root, added);
      return config;
    },
    report(logger) {
      if (warning !== undefined) logger.warn(warning);
      warning = undefined;
    },
  };
}
