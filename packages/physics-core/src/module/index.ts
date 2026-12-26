/**
 * Shared build-time module for a dimension physics package.
 */

import { defineGwenModule } from "@gwenjs/kit/module";
import type { GwenModule, GwenModuleFactory } from "@gwenjs/kit/module";
import type {
  AutoImport,
  DeepPartial,
  GwenConfigIssue,
  GwenSourceTransform,
  VitePlugin,
} from "@gwenjs/schema";
import { createLayerInlineTransform } from "../transforms/layer-inline.js";

/**
 * Layer names a dimension config needs at build time, re-exported from engine-free files so a
 * build tool reads them without the engine.
 */
export { LAYER_ALL, LAYER_ERROR_CODES, LayerRegistry, MAX_LAYERS } from "../layer-registry.js";
export type { GroupSelector, LayerSelector } from "../types.js";

/**
 * Input of {@link definePhysicsModule}.
 *
 * `setup` registers `plugin` with the resolved options, copies `autoImports`,
 * copies the fields of the Vite plugin built from those options, registers the
 * `physics:layer-inline` build transform of the module's own `name`, then the transforms of `sourceTransforms`.
 *
 * @template Options - Options stored under `configKey`.
 */
export interface PhysicsModuleDefinition<Options extends object = Record<string, unknown>> {
  /** Package name stored on `meta.name`. */
  readonly name: string;

  /** Config key stored on `meta.configKey`. */
  readonly configKey: string;

  /**
   * Core build this module needs, stored on `meta.coreBuild`.
   * Required: the helper adds no default and checks nothing; `defineGwenModule` does.
   */
  readonly coreBuild: { readonly id: string };

  /** Default options. The same object is returned on the module. */
  readonly defaults: DeepPartial<Options>;

  /**
   * Checks resolved options.
   * The property is absent when the caller does not pass a function.
   *
   * @param options - Resolved options.
   * @returns The caller's issues. An empty list accepts the options.
   */
  readonly validate?: (options: Options) => readonly GwenConfigIssue[];

  /** Runtime plugin declaration. Resolved options are attached at setup. */
  readonly plugin: {
    /** Package or file that exports the plugin factory. */
    readonly src: string;
    /** Named export of the plugin factory. */
    readonly export: string;
  };

  /**
   * Builds the Vite plugin from the resolved options.
   *
   * @param options - Resolved options.
   * @returns Vite plugin fields copied into the kit.
   */
  readonly vitePlugin: (options: Readonly<Options>) => VitePlugin;

  /** Auto-imports copied into the kit at setup, in this order. */
  readonly autoImports: readonly AutoImport[];

  /**
   * Extra build transforms built from the resolved options.
   * Setup registers them after `physics:layer-inline`, in the order returned.
   * The property is absent when the caller has none.
   *
   * @param options - Resolved options.
   * @returns The transforms to register.
   */
  readonly sourceTransforms?: (options: Readonly<Options>) => readonly GwenSourceTransform[];

  /**
   * Names, besides `defineLayers`, that `name` exports and a barrel `export *` of it must bind
   * to it. The `physics:layer-inline` unit declares them as terminal sources.
   * The property is absent when the caller has none.
   */
  readonly terminalNames?: readonly string[];
}

/**
 * Builds a GWEN module that registers one physics plugin.
 *
 * An empty `name` throws `GwenModuleDefinitionError` with code `KIT:MODULE_INVALID`.
 *
 * @template Options - Options stored under `configKey`.
 * @param definition - Name, core build, defaults, plugin declaration and Vite plugin.
 * @returns The module `defineGwenModule` validated, which is also a call: `module(options)`.
 */
export function definePhysicsModule<Options extends object = Record<string, unknown>>(
  definition: PhysicsModuleDefinition<Options>,
): GwenModuleFactory<Options> {
  const {
    name,
    configKey,
    coreBuild,
    defaults,
    validate,
    plugin,
    vitePlugin,
    autoImports,
    sourceTransforms,
    terminalNames,
  } = definition;
  const moduleDefinition: GwenModule<Options> = {
    meta: { name, configKey },
    defaults,
    setup(options, kit) {
      kit.addPlugin({ ...plugin, options });
      kit.addAutoImports([...autoImports]);
      kit.addVitePlugin({ ...vitePlugin(options) });
      kit.addSourceTransform(createLayerInlineTransform(name, terminalNames ?? []));
      if (sourceTransforms === undefined) return;
      for (const unit of sourceTransforms(options)) kit.addSourceTransform(unit);
    },
  };
  if (coreBuild !== undefined) moduleDefinition.meta.coreBuild = coreBuild;
  if (validate !== undefined) moduleDefinition.validate = validate;
  return defineGwenModule(moduleDefinition);
}
