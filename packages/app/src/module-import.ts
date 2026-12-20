import { validateGwenModule, type AnyGwenModule } from "@gwenjs/kit/module";
import { GwenError } from "@gwenjs/schema";
import { pathToFileURL } from "node:url";
import { AppErrorCodes, causeText } from "./error-codes";
import { resolveModuleEntry } from "./module-entry";
import { packageLoadError } from "./module-load";

/**
 * Dynamically imports a module by name.
 * An npm package is loaded from its `./module` export under `root`.
 * A local file is loaded through `read` (jiti in the caller).
 *
 * @param name - Npm package name, or the inferred `local:<slug>` when `read` loads a local file.
 * @param read - When set, loads that file instead of the package `./module` entry.
 * @param file - Absolute path of the local file. Set together with `read`.
 * @param root - Project root for `node_modules`. Defaults to `process.cwd()`.
 * @returns The resolved `GwenModule` exported as `default` or as the module object.
 *
 * @throws {GwenError} `APP:MODULE_ENTRY_MISSING` when the package has no `./module` export.
 *   That error is not wrapped. A missing `package.json` is wrapped as
 *   `APP:MODULE_LOAD_FAILED` with the same sentence as a failed import.
 * @throws {GwenError} `APP:MODULE_LOAD_FAILED` when the import throws.
 *   A local file names `file` and does not suggest installing a package.
 * @throws {GwenError} `KIT:MODULE_INVALID` when any field is invalid.
 *   The error is rethrown unchanged. `validateGwenModule(definition, file ?? name)`
 *   uses the file path as `module` when a local file has no usable name.
 *   A missing or empty `meta.name` is filled on a copy with the inferred name
 *   before that check. The imported object is not mutated.
 */
export async function loadModule(
  name: string,
  read?: () => Promise<unknown>,
  file?: string,
  root?: string,
): Promise<AnyGwenModule> {
  let value: unknown;

  if (read !== undefined) {
    try {
      value = await read();
    } catch (cause) {
      throw new GwenError(
        AppErrorCodes.MODULE_LOAD_FAILED,
        `Failed to load local module "${name}" from ${file}. Cause: ${causeText(cause)}`,
        { cause },
      );
    }
  } else {
    let specifier: string;
    try {
      specifier = pathToFileURL(resolveModuleEntry(root ?? process.cwd(), name)).href;
    } catch (cause) {
      if (cause instanceof GwenError) throw cause;
      throw packageLoadError(
        name,
        cause,
        cause instanceof Error && "code" in cause && cause.code === "ENOENT",
      );
    }
    try {
      value = await import(/* @vite-ignore */ specifier);
    } catch (cause) {
      throw packageLoadError(name, cause, false);
    }
  }

  const imported: { default?: unknown } & Record<string, unknown> = value as typeof imported; // boundary: a dynamic import() result is untyped

  const definition: unknown = imported.default ?? imported;
  const checked = file !== undefined ? withInferredModuleName(definition, name) : definition;
  validateGwenModule(checked, file ?? name);
  return checked;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * A local file with a missing or empty `meta.name` is checked as a copy
 * that carries the inferred name. Any other `meta.name` is left as it is.
 * The imported object is not mutated.
 */
function withInferredModuleName(definition: unknown, inferred: string): unknown {
  if (!isObjectRecord(definition)) return definition;
  const meta = definition["meta"];
  if (!isObjectRecord(meta)) return definition;
  const explicit = meta["name"];
  if (explicit !== undefined && explicit !== "") return definition;
  return { ...definition, meta: { ...meta, name: inferred } };
}
