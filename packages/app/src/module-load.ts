/**
 * @file Load errors and the loader of the default modules (Node.js only).
 */

import { GwenError, type GwenOptionalSlot } from "@gwenjs/schema";
import { validateGwenModule, type AnyGwenModule } from "@gwenjs/kit/module";
import { DEFAULT_MODULES } from "./default-modules";
import { AppErrorCodes, causeText } from "./error-codes";
import type { FrameworkProviderTable } from "./framework-providers";
import type { LoadedModule } from "./module-prepare";

/**
 * `APP:MODULE_LOAD_FAILED` for a package import.
 * `missingPackage` is the install hint: a missing `package.json` has no
 * "Cannot find package" text, and the dev hint still names `gwen add`.
 */
export function packageLoadError(name: string, cause: unknown, missingPackage: boolean): GwenError {
  const missing =
    missingPackage || (cause instanceof Error && cause.message.includes("Cannot find package"));
  return new GwenError(
    AppErrorCodes.MODULE_LOAD_FAILED,
    `Failed to load module "${name}". ` +
      `Check that the package is installed and the name is spelled correctly. ` +
      `Cause: ${causeText(cause)}`,
    {
      cause,
      hint: __GWEN_DEV__
        ? missing
          ? `run 'gwen add ${name}' to install it.`
          : undefined
        : undefined,
    },
  );
}

/**
 * What the `load` of the optional slot at `path` of `owner` gives. `APP:MODULE_LOAD_FAILED` when it
 * throws.
 */
export async function loadSlot(
  slot: GwenOptionalSlot,
  path: string,
  owner: string,
): Promise<unknown> {
  try {
    return await slot.load();
  } catch (cause) {
    throw new GwenError(
      AppErrorCodes.MODULE_LOAD_FAILED,
      `Failed to load the module of "${path}", brought by "${owner}". Cause: ${causeText(cause)}`,
      { cause },
    );
  }
}

/** Each default module, in the order of `DEFAULT_MODULES`. */
export async function loadDefaultModules(): Promise<LoadedModule[]> {
  const defaults: LoadedModule[] = [];
  for (const row of DEFAULT_MODULES) {
    const mod = await loadDefaultModule(row.module);
    defaults.push({ name: mod.meta.name, mod });
  }
  return defaults;
}

/**
 * Loads a default module from `@gwenjs/app`, not from the project root.
 * The specifier is a package subpath the app lists as a dependency.
 */
export async function loadDefaultModule(specifier: string): Promise<AnyGwenModule> {
  let value: unknown;
  try {
    value = await import(/* @vite-ignore */ specifier);
  } catch (cause) {
    throw packageLoadError(specifier, cause, false);
  }
  const definition: unknown =
    (typeof value === "object" && value !== null && "default" in value
      ? value.default
      : undefined) ?? value;
  validateGwenModule(definition, specifier);
  return definition;
}

/**
 * Loads the module of each framework provider row that names one. The build reads their
 * `features`; their `setup` never runs. Rows keep the order of the table.
 */
export function loadProviderModules(table: FrameworkProviderTable): Promise<AnyGwenModule[]> {
  return Promise.all(
    Object.values(table.modules ?? {}).map((specifier) => loadDefaultModule(specifier)),
  );
}
