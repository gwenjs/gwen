// packages/kit/src/module/factory.ts
//
// A module is a function: `fixture({ level: 1 })` is an entry of `modules`, and so is the bare
// `fixture`. The function also carries the definition, so a loader reads it as a module.

import type { DeepPartial, GwenModule } from "@gwenjs/schema";

const CALL_KIND = "gwen:module-call";

/**
 * An entry of `modules` made by calling a module: the module and the options of that call.
 *
 * @template Options - The options shape of the module.
 */
export interface GwenModuleCall<Options extends object = object> {
  readonly kind: typeof CALL_KIND;
  readonly module: GwenModule<Options>;
  readonly options?: DeepPartial<Options> | undefined;
}

/**
 * A module returned by `defineGwenModule()`: its definition, and a call that makes an entry
 * of `modules` from partial options.
 *
 * @template Options - The options shape of the module.
 */
export type GwenModuleFactory<Options extends object = Record<string, never>> =
  GwenModule<Options> & ((options?: DeepPartial<Options>) => GwenModuleCall<Options>);

/** A module listed as it is in `modules`, with no call. It means a call with no options. */
export type GwenModuleBare = GwenModule<object> & (() => GwenModuleCall);

/** Makes the module a function that returns its call. The definition stays on the function. */
export function toModuleFactory<Options extends object>(
  definition: GwenModule<Options>,
): GwenModuleFactory<Options> {
  const factory = Object.assign(
    (options?: DeepPartial<Options>): GwenModuleCall<Options> => ({
      kind: CALL_KIND,
      module: factory,
      options,
    }),
    definition,
  );
  return factory;
}

function isRecordLike(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

function hasModuleName(value: unknown): boolean {
  if (!isRecordLike(value) || !("meta" in value)) return false;
  const meta = value.meta;
  return isRecordLike(meta) && "name" in meta && typeof meta.name === "string" && meta.name !== "";
}

/** True for the result of calling a module. */
export function isGwenModuleCall(value: unknown): value is GwenModuleCall {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === CALL_KIND &&
    "module" in value &&
    hasModuleName(value.module)
  );
}

/** True for a module listed bare in `modules`: a function that carries `meta.name`. */
export function isGwenModuleBare(value: unknown): value is GwenModuleBare {
  return typeof value === "function" && hasModuleName(value);
}

/** The `meta.name` of a module value: the call of a module, or the bare module. */
export function moduleValueName(value: GwenModuleCall | GwenModuleBare): string {
  return isGwenModuleCall(value) ? value.module.meta.name : value.meta.name;
}
