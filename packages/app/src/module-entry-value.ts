import {
  isGwenModuleBare,
  isGwenModuleCall,
  moduleValueName,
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

/** The module an entry of `modules` carries, and the options of its call. `undefined` for a name. */
export function moduleOfEntry(
  entry: GwenModuleEntry,
):
  | { readonly module: GwenModule; readonly options: Readonly<Record<string, unknown>> }
  | undefined {
  if (typeof entry === "string") return undefined;
  if (isGwenModuleCall(entry)) {
    const options: Readonly<Record<string, unknown>> = { ...entry.options };
    return { module: entry.module, options };
  }
  return { module: entry, options: {} };
}

/** The module name of an entry of `modules`: the string itself, or `meta.name` of a module value. */
export function moduleEntryName(entry: GwenModuleEntry): string {
  if (typeof entry === "string") return entry;
  return moduleValueName(entry);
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
    const value = moduleOfEntry(entry);
    if (value !== undefined) {
      loaded.push({
        name: value.module.meta.name,
        mod: value.module,
        index,
        options: value.options,
      });
      continue;
    }
    const name = moduleEntryName(entry);
    try {
      const mod = moduleLoader
        ? await moduleLoader(name)
        : await loadModule(name, undefined, undefined, root);
      loaded.push({ name, mod, index });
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
  return loaded;
}
