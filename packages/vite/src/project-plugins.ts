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
import type { ConfigEnv, Logger, Plugin, PluginOption, UserConfig } from "vite";
import { chosenPackageWarnings, type ChosenPackages } from "./chosen-packages.js";
import { ViteErrorCodes } from "./errors.generated.js";
import { replacedListWarnings, type ReplacedLists } from "./replaced-lists.js";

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
  /** Copied when the list is read: the next load empties the array of the modules' plugins. */
  readonly plugins: PluginOption[];
}

/** What Vite gives the `apply` of a plugin. */
interface Resolution {
  readonly config: UserConfig;
  readonly env: ConfigEnv;
}

export interface ProjectPlugins {
  /** The last item of `gwen()`. */
  readonly item: Plugin & PromiseLike<PluginOption[]>;
  /**
   * The config the list already resolved for `root`, `undefined` when `root` must be loaded.
   * `env` is absent in the load of the list itself.
   */
  reuse(root: string, config: UserConfig, env: ConfigEnv | undefined): ViteUserConfig | undefined;
  /**
   * Takes the plugins out of a resolved config: Vite reads them from the list only.
   * Rejects with `VITE:PROJECT_ROOT_MISMATCH` when the list is of another folder and Vite would run
   * a plugin of `root`, outside a preview.
   */
  take(root: string, resolved: ViteUserConfig): Promise<ViteUserConfig>;
  /**
   * Logs what a resolution says once Vite gives its logger: the warning of a list read from another
   * folder than Vite's root, then each list of a kit that the game replaces, then each version out
   * of the range of a kit that the game chose.
   */
  report(
    logger: Pick<Logger, "warn">,
    replaced: ReplacedLists | undefined,
    chosen: ChosenPackages | undefined,
  ): void;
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

/** The items of nested lists, as they are now. A promise stays one item. */
function items(option: PluginOption): PluginOption[] {
  return Array.isArray(option) ? option.flatMap(items) : [option];
}

/** True when Vite would run a plugin of `option`: awaited, flattened, then filtered by `apply`. */
async function runs(option: PluginOption, resolution: Resolution): Promise<boolean> {
  const value = await option;
  if (Array.isArray(value)) {
    const each = await Promise.all(value.map((item) => runs(item, resolution)));
    return each.includes(true);
  }
  if (!value) return false;
  const apply = "apply" in value ? value.apply : undefined;
  if (!apply) return true;
  const { config, env } = resolution;
  if (typeof apply !== "function") return apply === env.command;
  return Boolean(apply({ ...config, mode: env.mode }, env));
}

function realFolder(folder: string): string {
  const resolved = path.resolve(folder);
  return fs.existsSync(resolved) ? fs.realpathSync.native(resolved) : resolved;
}

/**
 * The one decision on a list read from another folder than Vite's `root`: an error when Vite would
 * run a plugin of `root`, a warning in a preview, or when only the list's folder has one.
 */
async function rootMismatch(
  listed: Listed,
  root: string,
  plugins: PluginOption[],
  resolution: Resolution,
): Promise<string | undefined> {
  if (realFolder(listed.folder) === realFolder(root)) return undefined;
  const vite = path.resolve(root);
  const read = `The Vite plugins were read from ${listed.folder}, not from the Vite root ${vite}:`;
  const line = `gwen({ root: ${JSON.stringify(vite)} })`;
  if (await runs(plugins, resolution)) {
    const lost = `${read} the plugins added in ${vite} do not run`;
    if (resolution.env.isPreview) return `[gwen-vite] ${lost} in this preview. Write ${line}.`;
    throw new GwenError(ViteErrorCodes.PROJECT_ROOT_MISMATCH, `${lost}. Write ${line}.`);
  }
  if (!(await runs(listed.plugins, resolution))) return undefined;
  return `[gwen-vite] ${read} the plugins added in ${listed.folder} run in this game. To run those of the Vite root instead, write ${line}.`;
}

export function createProjectPlugins(options: {
  readonly root: string | undefined;
  /** Runs the `config` hook on `root`, which calls {@link ProjectPlugins.take}. */
  readonly load: (root: string) => Promise<ViteUserConfig>;
}): ProjectPlugins {
  let listed: Listed | undefined;
  /** The list of the running resolution, when the hook has to load again. */
  let other: Listed | undefined;
  let asked: Resolution | undefined;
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
    listed = { folder, config, plugins: items(added) };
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
    reuse(root, config, env) {
      asked = env === undefined ? undefined : { config, env };
      const read = listed;
      listed = undefined;
      warning = undefined;
      const same = read !== undefined && realFolder(read.folder) === realFolder(root);
      other = same ? undefined : read;
      return same ? read.config : undefined;
    },
    async take(root, { plugins, ...config }) {
      added = isPluginOption(plugins) ? [plugins] : [];
      if (other !== undefined && asked !== undefined) {
        warning = await rootMismatch(other, root, added, asked);
      }
      return config;
    },
    report(logger, replaced = [], chosen = []) {
      if (warning !== undefined) logger.warn(warning);
      warning = undefined;
      for (const each of replacedListWarnings(replaced)) logger.warn(each);
      for (const each of chosenPackageWarnings(chosen)) logger.warn(each);
    },
  };
}
