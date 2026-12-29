/**
 * @file defineGwenModule — factory for GWEN build-time modules.
 *
 * All module types (`GwenKit`, `GwenModule`, `AutoImport`, etc.) are defined
 * in `@gwenjs/schema`. This file re-exports them and checks a definition
 * at runtime with `defineGwenModule()` / `validateGwenModule()`.
 *
 * Module authors should import from `@gwenjs/kit/module`:
 * ```ts
 * import { defineGwenModule } from '@gwenjs/kit/module'
 * import type { GwenKit } from '@gwenjs/kit/module'
 * ```
 */

export type {
  DeepPartial,
  AutoImport,
  VitePlugin,
  ViteUserConfig,
  GwenBuildHooks,
  GwenBaseConfig,
  GwenKit,
  GwenModuleDefinition,
  GwenModule,
  GwenSourceRange,
  GwenAstNode,
  GwenImportBinding,
  GwenAstArgument,
  GwenCallSite,
  GwenTransformEdit,
  GwenErrorCodeString,
  GwenTransformContext,
  GwenSourceTransform,
} from "@gwenjs/schema";

import type { AnyGwenModule, GwenBroughtModules, GwenModuleDefinition } from "@gwenjs/schema";
import { toModuleFactory, type GwenModuleFactory } from "./module/factory.js";
import { GwenModuleDefinitionError } from "./module-errors.js";

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** A module file exports an object, or the function `defineGwenModule()` returns. */
function isModuleRecord(value: unknown): value is Record<string, unknown> {
  return isObjectRecord(value) || typeof value === "function";
}

/** Plain objects and prototype-less records. Arrays and class instances are not. */
function isPlainObject(value: unknown): boolean {
  if (!isObjectRecord(value) || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function nameAccepted(rawName: unknown): boolean {
  return typeof rawName === "string" && rawName !== "" && rawName.trim() === rawName;
}

/**
 * Checks every field of a module definition and throws once.
 *
 * A non-object `def` (null, a number) is treated as `{}`.
 * `module` is `meta.name` when that is a non-empty string, otherwise
 * `fallbackName` or `"<anonymous>"`.
 *
 * @param def - Value exported by a module file, or passed to `defineGwenModule()`.
 * @param fallbackName - Label used when `meta.name` is missing or empty.
 */
export function validateGwenModule(
  def: unknown,
  fallbackName?: string,
): asserts def is AnyGwenModule {
  const record = isModuleRecord(def) ? def : {};
  const meta = record["meta"];
  const metaRecord = isObjectRecord(meta) ? meta : undefined;
  const rawName = metaRecord?.["name"];
  const moduleName =
    typeof rawName === "string" && rawName !== "" ? rawName : (fallbackName ?? "<anonymous>");
  const fields: string[] = [];

  if (metaRecord === undefined) {
    fields.push("meta");
  } else if (!nameAccepted(metaRecord["name"])) {
    fields.push("meta.name");
  }
  if (
    metaRecord !== undefined &&
    "configKey" in metaRecord &&
    typeof metaRecord["configKey"] !== "string"
  ) {
    fields.push("meta.configKey");
  }
  if (
    metaRecord !== undefined &&
    "version" in metaRecord &&
    typeof metaRecord["version"] !== "string"
  ) {
    fields.push("meta.version");
  }
  if (metaRecord !== undefined && "coreBuild" in metaRecord) {
    const coreBuild = metaRecord["coreBuild"];
    const id = isObjectRecord(coreBuild) ? coreBuild["id"] : undefined;
    if (typeof id !== "string" || id === "") fields.push("meta.coreBuild.id");
  }
  if ("defaults" in record) {
    const defaults = record["defaults"];
    if (!isPlainObject(defaults)) fields.push("defaults");
    else if (isObjectRecord(defaults) && "modules" in defaults) fields.push("defaults.modules");
  }
  if ("modules" in record && typeof record["modules"] !== "function") fields.push("modules");
  if (typeof record["setup"] !== "function") fields.push("setup");
  if ("validate" in record && typeof record["validate"] !== "function") fields.push("validate");

  if (fields.length > 0) throw new GwenModuleDefinitionError(moduleName, fields);
}

/** A weak type: the wide record of `GwenModuleDefinition` fits it, a record with a slot does not. */
type Listed = { readonly "gwen:no-slot"?: never };

/**
 * Defines a GWEN module — a build-time extension that registers runtime
 * plugins, auto-imports, and Vite extensions.
 *
 * Modules run in Node.js during `gwen dev`, `gwen build`, or `gwen prepare`.
 * They are the primary way to add capabilities to a GWEN project.
 *
 * Invalid fields throw {@link GwenModuleDefinitionError} (`KIT:MODULE_INVALID`).
 * The return value is a function that keeps `meta`, `defaults`, `setup` and the other fields of
 * `definition`. Call it with partial options to make an entry of `modules`, or list it bare.
 *
 * @template Options - The typed options shape this module accepts. With nothing to infer it from, the call takes no options. No option is named `modules`.
 * @template Brings - The slots of `definition.modules`. Inferred: with explicit `Options`, `modules` is a type error.
 * @param definition - Module definition: metadata, defaults, and `setup` function.
 * @returns The callable module, ready for use in `gwen.config.ts`.
 *
 * @example
 * ```ts
 * import { defineGwenModule } from '@gwenjs/kit/module'
 *
 * export default defineGwenModule<Physics2DOptions>({
 *   meta: { name: '@gwenjs/physics2d', configKey: 'physics2d' },
 *   defaults: { gravity: 9.81, iterations: 8 },
 *   async setup(options, gwen) {
 *     gwen.addPlugin({ src: '@gwenjs/physics2d', export: 'Physics2DPlugin', options })
 *     gwen.addAutoImports([{ name: 'usePhysics2D', from: '@gwenjs/physics2d' }])
 *   },
 * })
 *
 * // gwen.config.ts: modules: [physics2d({ gravity: 4 })]
 * ```
 */
/* @__NO_SIDE_EFFECTS__ */
export function defineGwenModule<
  Options extends object & { modules?: never } = Record<string, never>,
  Brings extends GwenBroughtModules = never,
>(
  definition: Omit<GwenModuleDefinition<Options>, "modules"> & {
    // `Listed` lets a definition typed without its slots pass, and refuses one that lists them.
    modules?(options: Options): Brings | Promise<Brings> | Listed | Promise<Listed>;
  },
): GwenModuleFactory<Options, Brings> {
  validateGwenModule(definition);
  return toModuleFactory<Options, Brings>(definition);
}
