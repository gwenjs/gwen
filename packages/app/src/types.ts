/**
 * @file @gwenjs/app — browser-safe types and defineConfig helper.
 *
 * This file has NO Node.js dependencies. It is safe to import in browser
 * contexts (e.g. gwen.config.ts bundled by Vite).
 */

import type { GwenBuildHooks, GwenModuleBare, GwenModuleCall } from "@gwenjs/kit/module";
import type { GwenContractEntries, GwenEngineConfig, GwenFeaturesConfig } from "@gwenjs/schema";
import type {
  GwenSceneName,
  GwenLogLevel,
  PluginDeclaration,
  ViewportRegion,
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

/**
 * A module entry in `gwen.config.ts`: the call of a module (`myModule({ level: 2 })`), or the
 * module itself (`myModule`, no options). The options come from the call: a name or a tuple is
 * refused, and so is a top-level section named by the `configKey` of the module.
 *
 * @example
 * ```typescript
 * modules: [myModule({ level: 2 }), otherModule],
 * ```
 */
export type GwenModuleEntry = GwenModuleCall | GwenModuleBare;

/**
 * The full GWEN framework configuration shape.
 *
 * Module options go through the call of a module, `modules: [physics2d({ ... })]`: the config holds
 * no section per module.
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
export interface GwenUserConfig {
  /**
   * List of modules to activate. Each entry is the call of a module, or the module itself — see
   * {@link GwenModuleEntry}. The options go in the call.
   */
  modules?: GwenModuleEntry[];

  /**
   * Static viewport declarations — normalized [0–1] screen regions. The key is reserved by the
   * app: the default `@gwenjs/renderer-core` module reads it, and this type needs no import of
   * that package.
   *
   * `RenderHostPlugin` registers them when it is installed.
   * If absent, a default fullscreen `'main'` viewport is created automatically.
   *
   * @example
   * ```ts
   * // Split-screen
   * viewports: {
   *   p1: { x: 0,   y: 0, width: 0.5, height: 1 },
   *   p2: { x: 0.5, y: 0, width: 0.5, height: 1 },
   * }
   * ```
   */
  viewports?: Record<string, ViewportRegion>;

  /**
   * Core engine configuration. With the internal loop a game gets `targetFPS` 0 (no picture
   * limit), `physicsHz` 60 and `maxCatchupSteps` `Math.max(2, Math.ceil(physicsHz / 15))`.
   * Every other omitted field, and each field with `loop: 'external'`, takes the engine default.
   */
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
   * The optimizer of the build and of the dev server, on unless `false`. `false` hoists nothing:
   * no `useQuery` array and no chunk column. `{ debug: true }` keeps it on and logs each chunk row
   * loop it leaves alone. The `optimizer` option of `gwen()` wins whole over this key. Read by the
   * build only: the browser does not get it.
   *
   * @default true
   *
   * @example
   * ```ts
   * optimizer: { debug: true }
   * ```
   */
  optimizer?: boolean | { debug?: boolean };

  /**
   * The module behind a contract entry `#gwen/<entry>`, by its `meta.name`. Needed when two modules
   * implement one entry and a file or a package imports it: without it that import fails
   * `APP:CONFIG_INVALID`. Read by the build only: the browser does not get it.
   *
   * @example
   * ```ts
   * contracts: { visual: "my-renderer" }
   * ```
   */
  contracts?: { readonly [Entry in keyof GwenContractEntries]?: string };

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
