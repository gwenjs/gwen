/**
 * @file The entries of `modules`: the call of a module, or the bare module. A module value is the
 * module itself, with the options of its call.
 */

import {
  isGwenModuleBare,
  isGwenModuleCall,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import type { LoadedModule } from "./module-prepare";
import type { GwenModuleEntry } from "./types";

/** An entry of `modules` that is a module and not its name: the call of a module, or the bare module. */
export function isModuleEntryValue(entry: unknown): entry is GwenModuleCall | GwenModuleBare {
  return isGwenModuleCall(entry) || isGwenModuleBare(entry);
}

/** The options of the call of a module value, none for the bare module or a call with no argument. */
function callOptions(entry: GwenModuleCall | GwenModuleBare): Readonly<Record<string, unknown>> {
  return isGwenModuleCall(entry) ? { ...entry.options } : {};
}

/**
 * Resolves the entries of `modules`, in order. A module value is used as it is, with the options
 * of its call.
 */
export function loadConfigEntries(entries: readonly GwenModuleEntry[]): LoadedModule[] {
  const loaded: LoadedModule[] = [];
  for (const [index, entry] of entries.entries()) {
    const mod = isGwenModuleCall(entry) ? entry.module : entry;
    loaded.push({ name: mod.meta.name, mod, index, options: callOptions(entry) });
  }
  return loaded;
}
