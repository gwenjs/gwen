/**
 * @file @gwenjs/app — browser-safe types and defineConfig helper.
 *
 * This file has NO Node.js dependencies. It is safe to import in browser
 * contexts (e.g. gwen.config.ts bundled by Vite).
 */

import type { GwenBuildHooks, GwenModuleBare, GwenModuleCall } from "@gwenjs/kit/module";
import type { GwenEngineConfig, GwenFeaturesConfig } from "@gwenjs/schema";
import type {
  GwenModuleOptions,
  GwenSceneName,
  GwenLogLevel,
  PluginDeclaration,
} from "@gwenjs/schema";

export type { GwenBuildHooks } from "@gwenjs/kit/module";

// ─── Logger and Debug Config ────────────────────────────────────────────────

/**
 * Logger configuration block in `gwen.config.ts`.
 *
 * @example
 * ```typescript
 * logger: {
 *   providers: [{ src: '@gwenjs/core', export: 'consoleLogProvider' }, { src: '/src/my-provider.ts' }],
 *   minLevel: 'info'
 * }
 * ```
 */
export interface GwenLoggerConfig {
  /**
   * Declarations of the providers that receive every log entry. The entry imports each
   * `{ src, export?, options? }` and passes the instance it builds to `createEngine`.
   * An instance fails `APP:CONFIG_INVALID`.
   * @default [consoleLogProvider()]
   */
  providers?: PluginDeclaration[];
  /**
   * Entries below this level are silently dropped before reaching providers.
   * `debug` when `engine.debug` is true, otherwise `'warn'`; when set, wins over `engine.debug`.
   */
  minLevel?: GwenLogLevel;
}

// ─── GwenModuleOptions (augmentable) ─────────────────────────────────────────

/**
 * Augmented by each module package to add typed options.
 *
 * @example Adding physics2d options
 * ```typescript
 * // In @gwenjs/physics2d:
 * declare module '@gwenjs/schema' {
 *   interface GwenModuleOptions {
 *     physics2d: { gravity?: { x?: number; y?: number } }
 *   }
 * }
 * ```
 */
export type { GwenModuleOptions } from "@gwenjs/schema";

/**
 * A module entry in `gwen.config.ts`: the npm package name of the module, the call of a module
 * (`myModule({ level: 2 })`), or the module itself (`myModule`, no options).
 *
 * A string entry takes its options from a top-level key, using the `configKey` declared in the
 * module's `meta`. A module value takes them from its call.
 *
 * @example
 * ```typescript
 * modules: [myModule({ level: 2 }), '@acme/my-module'],
 * ```
 */
export type GwenModuleEntry = string | GwenModuleCall | GwenModuleBare;

/**
 * The full GWEN framework configuration shape.
 *
 * Module-specific options are typed via {@link GwenModuleOptions} declaration merging.
 *
 * @example
 * ```typescript
 * // gwen.config.ts
 * import { defineConfig } from '@gwenjs/app'
 * import physics2d from '@gwenjs/physics2d/module'
 * export default defineConfig({
 *   modules: [physics2d({ pixelsPerMeter: 50 })],
 *   engine: { maxEntities: 5_000 },
 * })
 * ```
 */
export interface GwenUserConfig extends GwenModuleOptions {
  /**
   * List of modules to activate. Each entry is the npm package name, the call of a module, or the
   * module itself — see {@link GwenModuleEntry}. A string entry takes its options from a top-level
   * key, see {@link GwenModuleOptions}.
   */
  modules?: GwenModuleEntry[];

  /** Core engine configuration. Omitted fields keep the engine defaults. */
  engine?: Partial<GwenEngineConfig>;

  /** Initial scene name. Must match the first argument of `defineScene()`. */
  mainScene?: GwenSceneName;

  /** Logger configuration. */
  logger?: GwenLoggerConfig;

  /**
   * Optional engine features of the build. `true` keeps a feature, `false` leaves it out.
   * A name that is not an engine feature, or a value that is not a boolean, fails `APP:CONFIG_INVALID`.
   * The `features` option of `gwen()` wins key by key.
   *
   * @example
   * ```ts
   * features: { sceneHistory: true, hiddenHold: false }
   * ```
   */
  features?: GwenFeaturesConfig;

  /**
   * Global CSS files to inject into every page.
   * Paths are relative to the project root (e.g. `'./src/styles/global.css'`).
   *
   * @example
   * ```ts
   * globalCss: ['./src/styles/reset.css', './src/styles/global.css']
   * ```
   */
  globalCss?: string[];

  /** Direct Vite config extension (simple case). */
  vite?: Record<string, unknown>;

  /** Build-time hook subscriptions. */
  hooks?: Partial<GwenBuildHooks>;

  /**
   * Plugins to register directly (without a module), as declarations `{ src, export?, options? }`.
   * The entry imports each one and installs it after the bootstrap plugins, before the module ones.
   * An instance or a function fails `APP:CONFIG_INVALID`; a malformed declaration fails
   * `APP:PLUGIN_NOT_DECLARATIVE`.
   *
   * @example
   * ```ts
   * plugins: [{ src: '@gwenjs/physics2d', export: 'Physics2DPlugin', options: { gravity: { y: -9.81 } } }]
   * ```
   */
  plugins?: PluginDeclaration[];

  /**
   * Override the directory scanned for local plugins.
   * Set to `false` to disable auto-discovery.
   * @default 'src/plugins'
   */
  localPluginsDir?: string | false;

  /**
   * Override the directory scanned for local modules.
   * Set to `false` to disable auto-discovery.
   * @default 'src/modules'
   */
  localModulesDir?: string | false;
}

/** Fully resolved config (same shape as user config, with defaults filled in). */
export type ResolvedGwenConfig = GwenUserConfig & {
  engine: GwenEngineConfig;
  modules: GwenModuleEntry[];
  logger: GwenLoggerConfig & { minLevel: GwenLogLevel };
};

/**
 * Identity helper for `gwen.config.ts`. Provides TypeScript inference for module options.
 * This is a pure function with no Node.js dependencies — safe to import in the browser.
 *
 * @example
 * ```typescript
 * import { defineConfig } from '@gwenjs/app'
 * import physics2d from '@gwenjs/physics2d/module'
 * export default defineConfig({
 *   modules: [physics2d({ gravity: { x: 0, y: -9.81 } })],
 *   engine: { maxEntities: 5_000 },
 * })
 * ```
 */
export function defineConfig(config: GwenUserConfig): GwenUserConfig {
  return config;
}
