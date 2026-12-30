import { gwenAutoImportsPlugin } from "./auto-imports.js";
import { gwenVirtualPlugin } from "./virtual-env.js";
import { gwenActorPlugin } from "./actor.js";
import { gwenLayoutPlugin } from "./layout.js";
import { gwenTweenPlugin } from "./tween.js";
import { gwenHooksPlugin } from "./hooks.js";
import { gwenLocalPluginsPlugin } from "./local-plugins.js";
import { gwenLocalModulesPlugin } from "./local-modules.js";
import { gwenDevStripPlugin } from "./dev-strip.js";
import { gwenReleaseGluePlugin } from "./release-glue.js";
import { gwenEngineEntryPlugin } from "./engine-entry.js";
import { gwenWasmModulesDtsPlugin } from "./wasm-modules-dts.js";
import { gwenHmrPlugin } from "./hmr.js";
import {
  BUILT_IN_UNITS,
  OPTIMIZER_UNITS,
  optimizerDebug,
  optimizerEnabled,
} from "../pipeline/registry.js";
import { createTransformPipeline } from "../pipeline/transform-pipeline.js";
import type { GwenViteOptions } from "../types.js";
import type { Plugin, PluginOption } from "vite";

export { gwenAutoImportsPlugin, generateAutoImportsModule } from "./auto-imports.js";
export { gwenVirtualPlugin } from "./virtual-env.js";
export { gwenActorPlugin, generateActorsModule } from "./actor.js";
export { gwenLayoutPlugin, generateLayoutsModule } from "./layout.js";
export { gwenTweenPlugin, type GwenTweenOptions } from "./tween.js";
export { gwenHooksPlugin, generateHooksDts } from "./hooks.js";
export type { HooksPluginOptions } from "./hooks.js";
export {
  gwenLocalPluginsPlugin,
  scanLocalPluginFiles,
  generateLocalPluginsModule,
} from "./local-plugins.js";
export {
  gwenLocalModulesPlugin,
  inferModuleName,
  scanLocalModuleFiles,
  generateLocalModulesModule,
} from "./local-modules.js";
export { gwenDevStripPlugin, type GwenDevStripReport } from "./dev-strip.js";
export { gwenEngineEntryPlugin } from "./engine-entry.js";
export { gwenWasmModulesDtsPlugin, type WasmModulesDtsOptions } from "./wasm-modules-dts.js";

/** What makes a production build of the game smaller than a dev one. */
export function gwenReleasePlugins(): Plugin[] {
  return [gwenDevStripPlugin(), gwenReleaseGluePlugin()];
}

/** Built-in units, minus the name units a `disableNameInjection` option turns off. */
function enabledUnits(options: GwenViteOptions): typeof BUILT_IN_UNITS {
  return BUILT_IN_UNITS.filter((unit) => {
    if (unit.name === "gwen:layout-name" && options.layout?.disableNameInjection === true) {
      return false;
    }
    if (unit.name === "gwen:prefab-name" && options.prefab?.disableNameInjection === true) {
      return false;
    }
    return true;
  });
}

/**
 * Composite Vite plugin that wires together all GWEN sub-plugins:
 *
 * - `gwen:auto-imports` — virtual module for composable re-exports
 * - `gwen:virtual` — injects `virtual:gwen/env` constants
 * - `gwen:actor` — actor auto-discovery and the actors virtual module
 * - `gwen:layout` — layout virtual module
 * - `gwen:transform-pipeline` — AST units: system and actor names, layout and prefab names, actor dependency lists, async-context await wrapping, query hoisting, and column hoisting with `optimizer`
 * - `gwen:hmr` — serves `virtual:gwen/hmr` and registers the accept unit on serve
 * - `gwen:tween` — easing tree-shake analysis via `virtual:gwen/used-easings`
 * - `gwen:hooks` — generates `hooks.d.ts` from `src/hooks.ts`
 * - `gwen:local-plugins` — auto-discovers `src/plugins/`, generates `virtual:gwen/local-plugins`
 * - `gwen:local-modules` — auto-discovers `src/modules/`, generates `virtual:gwen/local-modules`
 * - `gwen:engine-entry` — resolves `#gwen/<x>` from the project root
 * - `gwen:wasm-modules-dts` — generates `wasm-modules.d.ts` from `loadWasmModule<T>({ name })` calls
 *
 * @param options - Plugin configuration. All sub-options are optional.
 *
 * @example vite.config.ts
 * ```ts
 * import { defineConfig } from 'vite'
 * import { gwenVitePlugin } from '@gwenjs/vite'
 *
 * export default defineConfig({
 *   plugins: [gwenVitePlugin()],
 * })
 * ```
 */
export function gwenVitePlugin(options: GwenViteOptions = {}): PluginOption {
  const pipeline = createTransformPipeline({
    units: [
      ...enabledUnits(options),
      ...(optimizerEnabled(options.optimizer) ? OPTIMIZER_UNITS : []),
    ],
    autoImports: options.autoImports ?? [],
    debug: optimizerDebug(options.optimizer),
  });
  return [
    pipeline,
    gwenHmrPlugin(pipeline.api, options),
    gwenAutoImportsPlugin(options),
    gwenVirtualPlugin(),
    gwenActorPlugin(options),
    gwenLayoutPlugin(options),
    gwenTweenPlugin(options),
    gwenHooksPlugin(options),
    gwenLocalPluginsPlugin(options),
    gwenLocalModulesPlugin(options),
    gwenWasmModulesDtsPlugin({
      ...options,
      dirs: () => [
        options.localPlugins === false ? false : options.localPlugins?.dir,
        options.localModules === false ? false : options.localModules?.dir,
      ],
    }),
    gwenEngineEntryPlugin(),
    gwenDevStripPlugin(),
  ];
}
