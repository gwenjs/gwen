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

/**
 * The module of a module value, the options of its call and its key `modules`. The bare module and
 * a call with no argument have neither.
 */
export function readEntry(entry: GwenModuleCall | GwenModuleBare) {
  const call = isGwenModuleCall(entry) ? entry : undefined;
  const mod = isGwenModuleCall(entry) ? entry.module : entry;
  const options: Readonly<Record<string, unknown>> = { ...call?.options };
  const changes: Readonly<Record<string, unknown>> = { ...call?.modules };
  return { mod, options, changes };
}

/**
 * Resolves the entries of `modules`, in order. A module value is used as it is, with the options
 * of its call.
 */
export function loadConfigEntries(entries: readonly GwenModuleEntry[]): LoadedModule[] {
  const loaded: LoadedModule[] = [];
  for (const [index, entry] of entries.entries()) {
    const { mod, options, changes } = readEntry(entry);
    loaded.push({ name: mod.meta.name, mod, index, options, changes });
  }
  return loaded;
}
