/**
 * @file The entries of `modules`, and the modules a module brings by slot. Types only.
 */

import type { DeepPartial } from "./config.js";
import type { GwenModule } from "./module";

/**
 * An entry of `modules` made by calling a module: the module and the options of that call.
 *
 * @template Options - The options shape of the module.
 * @template Brings - The modules the module brings, by slot name.
 */
export interface GwenModuleCall<
  Options extends object = object,
  Brings extends GwenBroughtModules = GwenBroughtModules,
> {
  readonly kind: "gwen:module-call";
  readonly module: GwenModule<Options>;
  readonly options?: DeepPartial<Options> | undefined;
  /** The changes of the game to the slots of this module. */
  readonly modules?: GwenSlotOverrides<Brings> | undefined;
}

/** A module listed as it is in `modules`, with no call. It means a call with no options. */
export type GwenModuleBare = GwenModule<object> & (() => GwenModuleCall);

/**
 * A slot the game can turn off with `false`, made by `optionalModule()`. `load` holds the only
 * `import()` of the package of the slot, and `package` names it.
 */
export interface GwenOptionalSlot<
  Entry extends GwenModuleCall | GwenModuleBare = GwenModuleCall | GwenModuleBare,
> {
  readonly kind: "gwen:optional-slot";
  readonly load: () => Promise<Entry>;
  readonly package: string;
}

/**
 * The modules a module brings, by slot name. A slot name is public: games write it. `false` or
 * `undefined` in a slot: the module does not bring it this time.
 */
export interface GwenBroughtModules {
  readonly [slot: string]: GwenModuleCall | GwenModuleBare | GwenOptionalSlot | false | undefined;
}

/**
 * What a game writes in the key `modules` of a call. For each slot: options of its module, another
 * module (called or bare), or `false` on an optional slot.
 */
export type GwenSlotOverrides<Brings extends GwenBroughtModules = GwenBroughtModules> =
  string extends keyof Brings
    ? { readonly [slot: string]: object | false | undefined }
    : { readonly [Slot in keyof Brings]?: SlotChange<Brings[Slot]> };

// The module value has no key `modules` here: its index signature would accept any nested name.
type SlotChange<Slot> =
  | (IsOptional<Exclude<Slot, false | undefined>> extends true ? false : never)
  | OptionsChange<SlotModule<Slot>>
  | Omit<GwenModuleCall, "modules">
  | GwenModuleBare;

// A slot the module leaves empty says nothing about it: only `optionalModule` opens `false`.
type IsOptional<Given> = [Given] extends [never]
  ? false
  : [Given] extends [GwenOptionalSlot]
    ? true
    : false;

type SlotModule<Slot> =
  Slot extends GwenOptionalSlot<infer Entry>
    ? SlotModule<Entry>
    : Slot extends { readonly module: infer Called }
      ? Called
      : Slot;

type OptionsChange<Module> =
  Module extends GwenModule<infer Options>
    ? OwnChange<Options, NestedChange<Module>> & {
        readonly modules?: NestedChange<Module>;
        readonly kind?: never;
      }
    : never;

// A kit with no option of its own: the index signature of its empty options would refuse `modules`.
type OwnChange<Options, Nested> = [Nested] extends [never]
  ? DeepPartial<Options>
  : [Options] extends [Record<string, never>]
    ? unknown
    : DeepPartial<Options>;

/** `never` for a module that brings none: its record has no known slot name. */
type NestedChange<Module> = Module extends { modules?(options: never): infer Given }
  ? Awaited<Given> extends GwenBroughtModules
    ? string extends keyof Awaited<Given>
      ? never
      : GwenSlotOverrides<Awaited<Given>>
    : never
  : never;
