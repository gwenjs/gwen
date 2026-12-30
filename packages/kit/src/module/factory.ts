// packages/kit/src/module/factory.ts
//
// A module is a function: `fixture({ level: 1 })` is an entry of `modules`, and so is the bare
// `fixture`. The function also carries the definition, so a loader reads it as a module.

import type {
  DeepPartial,
  GwenBroughtModules,
  GwenModule,
  GwenModuleBare,
  GwenModuleCall,
  GwenOptionalSlot,
  GwenSlotOverrides,
} from "@gwenjs/schema";

export type { GwenModuleBare, GwenModuleCall } from "@gwenjs/schema";

const CALL_KIND = "gwen:module-call";

/** The field of a module that brings others, with its slots typed. */
type Brought<Options, Brings> = { modules?(options: Options): Brings | Promise<Brings> };

/** The one argument of the call of such a module: its options, and the key `modules`. */
type BringerArgument<Options extends object, Brings extends GwenBroughtModules> = ([
  Options,
] extends [Record<string, never>]
  ? unknown
  : DeepPartial<Options>) & { readonly modules?: GwenSlotOverrides<Brings> };

/** The field `modules` of the factory: nothing to type for a module that brings none. */
type FactorySlots<Options, Brings> = string extends keyof Brings
  ? unknown
  : Brought<Options, Brings>;

/** The argument of the call, `modules` included for a module that brings others. */
type FactoryArgument<
  Options extends object,
  Brings extends GwenBroughtModules,
> = string extends keyof Brings ? DeepPartial<Options> : BringerArgument<Options, Brings>;

/** What the call returns: it keeps the typed slots of a module that brings others. */
type FactoryCall<
  Options extends object,
  Brings extends GwenBroughtModules,
> = string extends keyof Brings
  ? GwenModuleCall<Options>
  : GwenModuleCall<Options, Brings> & { readonly module: Brought<Options, Brings> };

/**
 * A module returned by `defineGwenModule()`: its definition, and a call that makes an entry
 * of `modules` from partial options.
 *
 * The type is an intersection, its conditions are inside: TypeScript then keeps its name in the
 * declarations of a package. A conditional type at the top would be written out in full.
 *
 * @template Options - The options shape of the module.
 * @template Brings - The modules it brings, by slot name. `never` when it brings none.
 */
export type GwenModuleFactory<
  Options extends object = Record<string, never>,
  Brings extends GwenBroughtModules = never,
> = GwenModule<Options> &
  FactorySlots<Options, Brings> &
  ((options?: FactoryArgument<Options, Brings>) => FactoryCall<Options, Brings>);

/** Makes the module a function that returns its call. The definition stays on the function. */
export function toModuleFactory<Options extends object, Brings extends GwenBroughtModules>(
  definition: GwenModule<Options>,
): GwenModuleFactory<Options, Brings>;
export function toModuleFactory(definition: GwenModule<object>): GwenModuleBare {
  const factory: GwenModuleBare = Object.assign(
    (argument?: { readonly modules?: GwenSlotOverrides }): GwenModuleCall => {
      if (!("modules" in definition) || argument === undefined) {
        return { kind: CALL_KIND, module: factory, options: argument };
      }
      // Two copies, so that two calls of the same argument share no container.
      const { modules, ...options } = argument;
      const slots = modules === undefined ? {} : { modules: { ...modules } };
      return { kind: CALL_KIND, module: factory, options, ...slots };
    },
    definition,
  );
  return factory;
}

/**
 * A slot of `modules()` that the game can turn off: `load` holds the only `import()` of it, and
 * `package` is the package it loads, which the build looks for before it calls `load`.
 */
export function optionalModule<Entry extends GwenModuleCall | GwenModuleBare>(
  load: () => Promise<Entry>,
  options: { readonly package: string },
): GwenOptionalSlot<Entry> {
  // A kit built before `package`, or plain JS, gives no options.
  return { kind: "gwen:optional-slot", load, package: options?.package };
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
