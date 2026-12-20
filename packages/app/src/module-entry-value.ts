/**
 * @file The entries of `modules`: a module name, the call of a module, or the bare module.
 * A name is loaded. A module value is the module itself, with the options of its call.
 */

import {
  isGwenModuleBare,
  isGwenModuleCall,
  type GwenModule,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import { GwenError } from "@gwenjs/schema";
import { AppErrorCodes, causeText } from "./error-codes";
import { loadModule } from "./module-import";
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

async function loadNamed(
  name: string,
  moduleLoader: ((name: string) => Promise<GwenModule>) | undefined,
  root: string,
): Promise<GwenModule> {
  try {
    return moduleLoader
      ? await moduleLoader(name)
      : await loadModule(name, undefined, undefined, root);
  } catch (cause) {
    if (
      cause instanceof GwenError &&
      (cause.code === AppErrorCodes.MODULE_LOAD_FAILED ||
        cause.code === AppErrorCodes.MODULE_ENTRY_MISSING)
    ) {
      throw cause;
    }
    const hint =
      cause instanceof Error && cause.message.includes("Cannot find package")
        ? ` Hint: run 'gwen add ${name}' to install it.`
        : "";
    throw new GwenError(
      AppErrorCodes.MODULE_LOAD_FAILED,
      `Failed to load module "${name}": ${causeText(cause)}${hint}`,
      { cause },
    );
  }
}

/**
 * Resolves the entries of `modules`, in order. A module value is used as it is, with the options
 * of its call. A name goes through `moduleLoader`, or through the package `./module` export.
 *
 * @throws {GwenError} `APP:MODULE_LOAD_FAILED` or `APP:MODULE_ENTRY_MISSING` when a name does not load.
 */
export async function loadConfigEntries(
  entries: readonly GwenModuleEntry[],
  moduleLoader: ((name: string) => Promise<GwenModule>) | undefined,
  root: string,
): Promise<LoadedModule[]> {
  const loaded: LoadedModule[] = [];
  for (const [index, entry] of entries.entries()) {
    if (typeof entry === "string") {
      loaded.push({ name: entry, mod: await loadNamed(entry, moduleLoader, root), index });
      continue;
    }
    const mod = isGwenModuleCall(entry) ? entry.module : entry;
    loaded.push({ name: mod.meta.name, mod, index, options: callOptions(entry) });
  }
  return loaded;
}
