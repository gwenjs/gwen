import type { AutoImport } from "@gwenjs/kit";
import type { GwenTweenOptions } from "./plugins/tween.js";
import type { HooksPluginOptions } from "./plugins/hooks.js";

/**
 * Options for the `gwen:actor` sub-plugin.
 */
export interface ActorPluginOptions {
  /**
   * Directory (relative to project root) scanned for actor files.
   * @default 'src/actors'
   */
  dir?: string;
  /**
   * `false` skips accept code under `dir` and this folder's server reaction.
   * An edit is applied in place. A file added or removed in the folder reloads
   * the page with `VITE:HMR_FILE_LIST_CHANGED`.
   * @default true
   */
  hmr?: boolean;
}

/**
 * Options for the `gwen:local-plugins` sub-plugin.
 */
export interface LocalPluginsOptions {
  /**
   * Directory (relative to project root) scanned for local plugin files.
   * @default 'src/plugins'
   */
  dir?: string;
  /**
   * `false` skips accept code under `dir` and this folder's server reaction.
   * An edit is applied in place. A file added or removed in the folder reloads
   * the page with `VITE:HMR_FILE_LIST_CHANGED`.
   * @default true
   */
  hmr?: boolean;
}

/**
 * Options for the `gwen:local-modules` sub-plugin.
 */
export interface LocalModulesOptions {
  /**
   * Directory (relative to project root) scanned for local module files.
   * @default 'src/modules'
   */
  dir?: string;
  /**
   * `false` skips accept code under `dir`. `gwen()` does not read this option:
   * it restarts the dev server on a change under `localModulesDir` of
   * `gwen.config.ts`. The `gwen:local-modules` sub-plugin of `gwenVitePlugin()`
   * does not react to the folder.
   * @default true
   */
  hmr?: boolean;
}

/**
 * Options for the `gwen:layout` sub-plugin.
 */
export interface GwenLayoutOptions {
  /**
   * Glob patterns for layout source files.
   * @default ['src/layouts/**\/*.ts', 'src/**\/*.layout.ts']
   */
  include?: string[];

  /**
   * When true, `gwen:layout-name` is not registered.
   * When false, each `const` layout is followed by a dev-only statement:
   * `__GWEN_DEV__ && Object.assign(Name, { __layoutName__: "Name" })`.
   * @default false
   */
  disableNameInjection?: boolean;
}

/**
 * Options of the prefab names, read by `gwenVitePlugin()`.
 */
export interface GwenPrefabOptions {
  /**
   * When true, `gwen:prefab-name` is not registered.
   * When false, `const Name = definePrefab(list)` gets `name: "Name"` in its options, in every
   * build. A `name` you wrote and options that are not an object literal are left as is.
   * @default false
   */
  disableNameInjection?: boolean;
}

/**
 * Top-level options for the `gwenVitePlugin` / individual sub-plugins.
 */
export interface GwenViteOptions {
  /**
   * Auto-import entries to expose via `virtual:gwen/auto-imports`.
   * @default []
   */
  autoImports?: AutoImport[];

  /**
   * Directory (relative to project root) where generated files are written.
   * @default '.gwen'
   */
  gwenDir?: string;

  /**
   * Whether to generate the auto-import `.d.ts` files and `wasm-modules.d.ts`.
   * Set to `false` to opt out.
   * @default true
   */
  dts?: boolean;

  /** Options for the actor auto-discovery sub-plugin. */
  actors?: ActorPluginOptions;

  /** Options for the layout virtual module sub-plugin. */
  layout?: GwenLayoutOptions;

  /** Options of the prefab names. */
  prefab?: GwenPrefabOptions;

  /** Options for the tween easing analysis sub-plugin. */
  tween?: GwenTweenOptions;

  /**
   * Options for the `gwen:hooks` sub-plugin.
   * When omitted the plugin uses `'src/hooks.ts'` as the default hooks file.
   */
  hooks?: HooksPluginOptions;

  /**
   * Options for the `gwen:local-plugins` sub-plugin.
   * Set to `false` to disable auto-discovery of `src/plugins/`.
   * @default { dir: 'src/plugins', hmr: true }
   */
  localPlugins?: LocalPluginsOptions | false;

  /**
   * Options for the `gwen:local-modules` sub-plugin.
   * Set to `false` to disable auto-discovery of `src/modules/`.
   * @default { dir: 'src/modules', hmr: true }
   */
  localModules?: LocalModulesOptions | false;

  /**
   * On unless `optimizer: false`. It hoists the array of `useQuery([A, B])` to a module constant
   * (`gwen:query-hoist`, a built-in unit), and `gwen:hoist-chunk-columns`, after the built-in
   * units, reads each `chunk.get(Def)` of a chunk row loop once, before that loop.
   * `false` removes both units and keeps every other one. An options object keeps it on.
   *
   * @default true
   */
  optimizer?: boolean | GwenOptimizerUserOptions;
}

/**
 * Options of the optimizer. Passing an object turns it on, like `true` (see
 * GwenViteOptions.optimizer).
 */
export interface GwenOptimizerUserOptions {
  /** Logs one line per chunk row loop the unit inspects and leaves alone, through the Vite logger. */
  debug?: boolean;
}
