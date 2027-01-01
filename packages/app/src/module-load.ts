/**
 * @file Load errors and the loader of the default modules (Node.js only).
 */

import { GwenError, type GwenOptionalSlot } from "@gwenjs/schema";
import { validateGwenModule, type AnyGwenModule } from "@gwenjs/kit/module";
import { DEFAULT_MODULES } from "./default-modules";
import { AppErrorCodes, causeText } from "./error-codes";
import type { FrameworkProviderTable } from "./framework-providers";
import { kitCause, limitOf } from "./node-fallback";
import type { LoadedModule } from "./module-prepare";

/**
 * `APP:MODULE_LOAD_FAILED` for a package import. The dev hint names `gwen add` when the
 * package is not found.
 */
function packageLoadError(name: string, cause: unknown): GwenError {
  const missing = cause instanceof Error && cause.message.includes("Cannot find package");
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
      `Failed to load the module of "${path}", brought by "${owner}". Cause: ${kitCause(cause)}`,
      { cause },
    );
  }
}

/** `APP:MODULE_SETUP_FAILED` for what the `setup()` of the module `label` threw. */
export function setupError(label: string, cause: unknown): GwenError {
  return new GwenError(
    AppErrorCodes.MODULE_SETUP_FAILED,
    `${label} setup() threw: ${kitCause(cause)}`,
    { cause },
  );
}

/**
 * The build hook of a kit: a limit is said with the kit, another error stays as it is. What is no
 * function stays for hookable, which ignores it.
 */
export function limited(owner: string, event: string, hook: unknown): unknown {
  if (typeof hook !== "function") return hook;
  return async (...args: unknown[]): Promise<void> => {
    try {
      await hook(...args);
    } catch (cause) {
      const limit = limitOf(cause);
      if (limit === undefined) throw cause;
      const message = `Module "${owner}" hook "${event}" threw: ${limit}`;
      throw new GwenError(AppErrorCodes.MODULE_LOAD_FAILED, message, { cause });
    }
  };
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
    throw packageLoadError(specifier, cause);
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
