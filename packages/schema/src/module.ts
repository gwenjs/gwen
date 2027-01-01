/**
 * Build-time module types for the GWEN framework.
 *
 * Defined in `@gwenjs/schema` so that `@gwenjs/app` and `@gwenjs/vite`
 * can reference `GwenModule` and `GwenKit` without depending on `@gwenjs/kit`,
 * eliminating circular dependency risk when built-in features are extracted
 * from core into kit-authored GwenModules.
 *
 * `@gwenjs/kit` re-exports everything from here for module authors.
 *
 * @module
 */

import type { GwenConstantCall } from "./constant-call.js";
import type { GwenBroughtModules } from "./module-slots";
import type { DeepPartial } from "./config.js";
import type { GwenDefiner } from "./definer.js";
import type { GwenImplements } from "./contract-entries.js";
import type { GwenConfigIssue } from "./engine-config.js";
import type { GwenPluginRequires, GwenServiceKey } from "./plugin.js";
import type { GwenFeatureName, GwenModuleFeature } from "./features.js";
import type { GwenSourceTransform } from "./source-transform.js";

// ─── AutoImport ───────────────────────────────────────────────────────────────

/**
 * Declares a composable or utility to be auto-imported into game code.
 *
 * Registered entries become available in game source files without an explicit
 * `import` statement. The `@gwenjs/vite` plugin reads these declarations at
 * build time and generates the `#gwen` virtual module.
 *
 * @example
 * ```ts
 * import type { AutoImport } from '@gwenjs/schema'
 *
 * const entry: AutoImport = {
 *   name: 'usePhysics2D',
 *   from: '@gwenjs/physics2d',
 *   as: 'usePhysics',
 * }
 * ```
 *
 */
export interface AutoImport {
  /** The exported name from the source module. */
  name: string;
  /** The npm package or path to import from. */
  from: string;
  /** Override the local name used in auto-import (default: same as `name`). */
  as?: string;
}

// ─── VitePlugin / ViteUserConfig ─────────────────────────────────────────────

/**
 * Minimal Vite plugin shape, compatible with Vite's `Plugin` type.
 *
 * Typed as `Record<string, unknown>` so that `@gwenjs/schema` and
 * `@gwenjs/kit` remain isomorphic (usable in browser and Node.js alike)
 * without a hard dependency on the `vite` package.
 *
 */
export type VitePlugin = Record<string, unknown>;

/**
 * Minimal Vite user config shape, compatible with Vite's `UserConfig` type.
 *
 * Typed as `Record<string, unknown>` so that `@gwenjs/schema` remains
 * isomorphic without a direct Vite dependency. Passed to
 * {@link GwenKit.extendViteConfig}.
 *
 */
export type ViteUserConfig = Record<string, unknown>;

// ─── GwenBuildHooks ──────────────────────────────────────────────────────────

/**
 * Build-time hook map for the GWEN framework.
 *
 * Only available in Node.js context (CLI, Vite build). Module `setup()`
 * functions can subscribe via {@link GwenKit.hook}.
 *
 * @example
 * ```ts
 * setup(_opts, gwen) {
 *   gwen.hook('build:done', () => console.log('Build complete'))
 * }
 * ```
 *
 */
export interface GwenBuildHooks {
  /** Fired before any module `setup()` runs. */
  "build:before": () => void;
  /** Fired after all module `setup()` calls are complete. */
  "build:done": () => void;
  /** Fired immediately before a module's `setup()` runs. */
  "module:before": (mod: { meta: { name: string } }) => void;
  /** Fired immediately after a module's `setup()` completes. */
  "module:done": (mod: { meta: { name: string } }) => void;
}

// ─── GwenBaseConfig ──────────────────────────────────────────────────────────

/**
 * Minimal resolved config shape exposed to module `setup()` via
 * {@link GwenKit.options}.
 *
 * `@gwenjs/app` extends this with the full `ResolvedGwenConfig` type. When
 * writing a module, access these fields via `gwen.options` rather than
 * importing `GwenBaseConfig` directly.
 *
 * @example
 * ```ts
 * import type { GwenBaseConfig } from '@gwenjs/schema'
 *
 * function getTargetFPS(config: GwenBaseConfig): number {
 *   return config.engine?.targetFPS ?? 60
 * }
 * ```
 *
 */
export interface GwenBaseConfig {
  /**
   * Module entries: a module given as a value (the module itself, or the result of calling it
   * with options). Both value forms carry `meta.name`.
   */
  modules?: Array<
    | { readonly meta: { readonly name: string } }
    | { readonly module: { readonly meta: { readonly name: string } } }
  >;
  engine?: {
    maxEntities?: number;
    targetFPS?: number;
    variant?: string;
    loop?: string;
    maxDeltaSeconds?: number;
  };
  [key: string]: unknown;
}

// ─── PluginDeclaration ────────────────────────────────────────────────────────

/**
 * A path-based plugin declaration used by module `setup()` functions.
 *
 * Instead of passing a runtime instance to `kit.addPlugin()`, modules declare
 * WHERE the plugin lives. `@gwenjs/vite` reads these declarations at build time
 * and generates a static `import` in the virtual entry — no esbuild duplication.
 * An instance, a function or non-serializable options are rejected with APP:PLUGIN_NOT_DECLARATIVE.
 *
 * @example
 * ```ts
 * setup(_opts, gwen) {
 *   gwen.addPlugin({ src: '@gwenjs/renderer-core', export: 'ScreenPlugin', options: { fov: 75 } })
 * }
 * ```
 */
export interface PluginDeclaration {
  /** npm package name or project-root-relative file path. */
  src: string;
  /** Named export to import. Omit to use the default export. */
  export?: string;
  /** Options passed as the first argument to the factory. Must be JSON-serializable. */
  options?: unknown;
  /**
   * Where the options come from at run time, instead of `options`.
   * A string is a top-level key of `gwen.config`: its run-time value is the options, `{}` when absent.
   * A map goes from an option field to a `gwen.config` key: the options are `{ field: gwenConfig[key] }`,
   * and a field whose key has no value stays `undefined`.
   * Exclusive with `options`: a declaration with both is refused with `APP:PLUGIN_NOT_DECLARATIVE`.
   * The type allows both so the run-time check stays the guard.
   */
  optionsFrom?: string | { readonly [optionField: string]: string };
  /**
   * Runtime plugin name of what this declaration builds. Data only, read at build time.
   * Keep it equal to the `name` of the plugin instance. A later declaration lists it in
   * `requires.plugins` and the build checks it is installed before. Absent = this declaration
   * satisfies no `requires.plugins` name, except a framework provider matched by `src` and `export`.
   */
  name?: string;
  /**
   * Hard requirements and optional services of the plugin this declaration builds.
   * Data only, read at build time. Keep it equal to the `requires` of the plugin instance.
   * The build installs a framework provider right before the first declaration that
   * requires it, and fails with `APP:SERVICE_PROVIDER_MISSING` when a hard service has no provider.
   * A `requires.plugins` name must be installed before: `APP:PLUGIN_REQUIREMENT_ORDER` when its
   * installer is declared later, `APP:PLUGIN_REQUIREMENT_MISSING` when none installs it.
   */
  requires?: GwenPluginRequires;
  /**
   * Service keys the plugin this declaration builds provides. Data only.
   * Keep it equal to the `provides` of the plugin instance.
   */
  provides?: readonly GwenServiceKey[];
  /**
   * Install this plugin only when `__GWEN_DEV__` is true: in `vite dev` and in `vite build --mode development`.
   * The generated entry loads it with a dynamic `import()` inside an `if (__GWEN_DEV__)` block, so a
   * production build holds no chunk of it. A declaration without `devOnly` is never satisfied by a
   * `devOnly` one, and a `devOnly` declaration may require the dev-only engine keys (`introspection`).
   * Absent = installed in every build. Only `true` (or absent) is valid.
   */
  devOnly?: true;
}

// ─── GwenKit ─────────────────────────────────────────────────────────────────

/**
 * The build-time API provided to module `setup()` functions.
 *
 * Available only during `gwen dev`, `gwen build`, and `gwen prepare`
 * (Node.js context). Not available at browser runtime.
 *
 * @example
 * ```ts
 * import { defineGwenModule } from '@gwenjs/kit/module'
 *
 * export default defineGwenModule({
 *   meta: { name: '@gwenjs/physics2d' },
 *   setup(options, gwen) {
 *     gwen.addPlugin({ src: '@gwenjs/physics2d', export: 'Physics2DPlugin', options })
 *     gwen.addAutoImports([{ name: 'usePhysics2D', from: '@gwenjs/physics2d' }])
 *   },
 * })
 * ```
 *
 */
export interface GwenKit {
  /**
   * Registers a runtime plugin to be loaded when the engine starts.
   *
   * @param plugin - A declaration of where the plugin lives: `src` is the package or file, `export` is the named factory, and `options` is JSON passed to that factory.
   * @example
   * gwen.addPlugin({ src: '@gwenjs/physics2d', export: 'Physics2DPlugin', options })
   */
  addPlugin(plugin: PluginDeclaration): void;

  /**
   * Registers composables or utilities for auto-import via the `#gwen`
   * virtual module. The `@gwenjs/vite` plugin aggregates all declarations.
   *
   * @param imports - Array of {@link AutoImport} declarations.
   * @example
   * gwen.addAutoImports([
   *   { name: 'usePhysics2D', from: '@gwenjs/physics2d' },
   *   { name: 'useBoxCollider', from: '@gwenjs/physics2d', as: 'useBox' },
   * ])
   */
  addAutoImports(imports: AutoImport[]): void;

  /**
   * Adds a Vite plugin to the build pipeline.
   * Plugins from modules are inserted before the user's `vite.plugins` array.
   *
   * @param plugin - One Vite plugin: an object with a non-empty string `name`.
   * @throws {GwenError} `KIT:VITE_PLUGIN_INVALID` for any other value, a list or a promise included.
   */
  addVitePlugin(plugin: VitePlugin): void;

  /**
   * Registers a build transform. It runs once per module, after the built-in
   * units. The module does not import `@gwenjs/vite`.
   *
   * @param transform - `name` is `<namespace>:<transform>` in lower case. `gwen:` is reserved.
   * @example
   * gwen.addSourceTransform({
   *   name: 'tint:inline',
   *   run(_program, ctx) {
   *     return []
   *   },
   * })
   */
  addSourceTransform(transform: GwenSourceTransform): void;

  /**
   * Says the module needs a feature in this build, whatever the source uses. Call it from `setup`,
   * for example when a module option turns the feature on. An unknown name fails the build
   * (`APP:CONFIG_INVALID`) once every module has run its `setup`.
   *
   * @param feature - An engine feature, or a feature a module of the build declares.
   * @example
   * if (options.timeScale) gwen.useFeature('audioTimeScale')
   */
  useFeature(feature: GwenFeatureName): void;

  /**
   * Extends the Vite user config. The extender receives the accumulated config
   * and returns a partial override. Overrides apply as a shallow spread: the
   * last extender's top-level keys replace earlier ones.
   *
   * @param extender - Function that receives the current config and returns overrides.
   * @example
   * gwen.extendViteConfig(config => ({
   *   resolve: { alias: { '~assets': '/src/assets' } },
   * }))
   */
  extendViteConfig(extender: (config: ViteUserConfig) => Partial<ViteUserConfig>): void;

  /**
   * Subscribes to a build-time hook.
   *
   * @param event - A {@link GwenBuildHooks} event name.
   * @param fn - Handler matching the hook signature.
   */
  hook<H extends keyof GwenBuildHooks>(event: H, fn: GwenBuildHooks[H]): void;

  /** The fully resolved and merged `gwen.config.ts` options. */
  readonly options: GwenBaseConfig;
}

// ─── GwenModuleDefinition / GwenModule ───────────────────────────────────────

/**
 * A module's `features` as a function of its resolved options. The parameter is checked
 * bivariantly, as `setup` of {@link GwenModuleDefinition} is, so `GwenModule<{ o: boolean }>`
 * assigns to `GwenModule`.
 */
export type GwenModuleFeaturesFn<Options extends object = Record<string, never>> = {
  bivarianceHack(options: Options): readonly GwenModuleFeature[];
}["bivarianceHack"];

/**
 * The definition object passed to `defineGwenModule()`.
 *
 * Describes a build-time module: its metadata, default options, and `setup`
 * function that configures the GWEN build pipeline.
 *
 * @template Options - The typed options shape this module accepts.
 *
 * @example
 * ```ts
 * import type { GwenModuleDefinition } from '@gwenjs/schema'
 *
 * interface MyOptions { debug?: boolean }
 *
 * const definition: GwenModuleDefinition<MyOptions> = {
 *   meta: { name: '@my-scope/gwen-module', configKey: 'myModule' },
 *   defaults: { debug: false },
 *   setup(options, gwen) { ... },
 * }
 * ```
 *
 */
export interface GwenModuleDefinition<Options extends object = Record<string, never>> {
  /** Module metadata. */
  meta: {
    /** Full npm package name, e.g. `'@gwenjs/physics2d'`. */
    name: string;
    /**
     * Key in `gwen.config.ts` where this module's options are read from.
     * E.g. `'physics2d'` means the user writes `physics2d: { gravity: ... }`.
     */
    configKey?: string;
    /** Semver version string, e.g. `'1.2.3'`. */
    version?: string;
    /**
     * Core build this module needs, e.g. `{ id: 'physics2d' }`.
     * Absent means the build with no physics. Nothing reads this field yet.
     */
    coreBuild?: { id: string };
  };

  /**
   * The contract entries the module implements, `#gwen/<entry>`: entry name to the file that
   * exports it, a package specifier or a path from the project root. Data, read without running
   * `setup`. Two modules for one entry need a choice in `contracts` of `gwen.config.ts`.
   */
  implements?: GwenImplements;

  /**
   * The calls of the module that take constant data, see {@link GwenConstantCall}. Data, read
   * without running `setup` and checked for shape: a wrong entry, or a name used twice, is an
   * `APP:CONFIG_INVALID` issue. `GwenApp.constantCalls` lists them.
   *
   * `@gwenjs/vite` runs `check` on each call whose argument it reads, in a build and in dev.
   */
  constantCalls?: readonly GwenConstantCall[];

  /**
   * Default option values.
   * Merged with the user's module section by `mergeLayers`, user values over these defaults.
   */
  defaults?: DeepPartial<Options>;

  /**
   * The functions of the module's package that make what a function of GWEN makes, see
   * {@link GwenDefiner}. Data, read without running `setup` and checked for shape: a wrong entry,
   * or the same `call` and `from` twice, is an `APP:CONFIG_INVALID` issue. `GwenApp.definers`
   * lists them.
   *
   * `gwen()` gives `definers` to the build: a call of a declared function is read as the call of
   * GWEN it stands for. A definer that is surely wrong stops the build and the start of the dev
   * server, also with `APP:CONFIG_INVALID`: `from` resolves to nothing, or does not export `call`.
   * A `from` under `node_modules` is not checked.
   */
  definers?: readonly GwenDefiner[];

  /**
   * Optional features the module declares or needs, see {@link GwenModuleFeature}.
   * A name alone says the module needs that feature in every build.
   * A declaration with a `flag` makes the module own the feature; without one it adds `uses`
   * to an existing feature. `off: true` fixes the feature to `false`. `@gwenjs/app` checks them
   * and lists them.
   *
   * A function gets the resolved options (user values merged with `defaults`) and returns the
   * list. `@gwenjs/app` calls it once per module run. A function that throws, or returns
   * something other than an array, is an `APP:CONFIG_INVALID` issue at `<module>.features`.
   */
  features?: readonly GwenModuleFeature[] | GwenModuleFeaturesFn<Options>;

  /**
   * The modules this one brings, by slot name. Read from the resolved options before any `setup`,
   * so it must be pure. A slot name is public: a game reaches it with the key `modules` of the call.
   */
  modules?(options: Options): GwenBroughtModules | Promise<GwenBroughtModules>;

  /**
   * Checks resolved options for this module.
   * Paths are relative to the module section. The resolver sets `owner`.
   *
   * @param options - Resolved options (user values merged with `defaults`).
   * @returns Issues. An empty list means the options are accepted.
   */
  validate?(options: Options): readonly GwenConfigIssue[];

  /**
   * Build-time setup function. Runs in Node.js during `gwen dev`,
   * `gwen build`, or `gwen prepare`.
   *
   * Use the {@link GwenKit} argument to register plugins, auto-imports,
   * and Vite plugins.
   *
   * @param options - Resolved options (user values merged with `defaults`).
   * @param gwen - The build-time kit API.
   */
  setup(options: Options, gwen: GwenKit): void | Promise<void>;
}

/**
 * A resolved GWEN module instance returned by `defineGwenModule()`.
 *
 * Structurally identical to {@link GwenModuleDefinition}. The type alias
 * distinguishes a validated, returned definition from a raw definition literal.
 *
 * @template Options - The typed options shape this module accepts.
 */
export type GwenModule<Options extends object = Record<string, never>> =
  GwenModuleDefinition<Options>;

/**
 * Any module, whatever its options: the erased type of a module that is loaded, listed or stored
 * without its options type. `GwenModule<{ o: boolean }>` assigns to it with no cast, since
 * `setup`, `validate` and `features` take their options bivariantly.
 */
export type AnyGwenModule = GwenModule<Record<string, unknown>>;
