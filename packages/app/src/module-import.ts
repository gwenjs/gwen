import { validateGwenModule, type AnyGwenModule } from "@gwenjs/kit/module";
import { GwenError } from "@gwenjs/schema";
import { AppErrorCodes, causeText } from "./error-codes";

/**
 * Loads a local module file through `read` (jiti in the caller).
 *
 * @param name - The inferred `local:<slug>` name of the file.
 * @param read - Imports the file.
 * @param file - Absolute path of the file.
 * @returns The resolved `GwenModule` exported as `default` or as the module object.
 *
 * @throws {GwenError} `APP:MODULE_LOAD_FAILED` when the import throws. It names `file`.
 * @throws {GwenError} `KIT:MODULE_INVALID` when any field is invalid.
 *   The error is rethrown unchanged. `validateGwenModule(definition, file)`
 *   uses the file path as `module` when the file has no usable name.
 *   A missing or empty `meta.name` is filled on a copy with the inferred name
 *   before that check. The imported object is not mutated.
 */
export async function loadModule(
  name: string,
  read: () => Promise<unknown>,
  file: string,
): Promise<AnyGwenModule> {
  let value: unknown;
  try {
    value = await read();
  } catch (cause) {
    throw new GwenError(
      AppErrorCodes.MODULE_LOAD_FAILED,
      `Failed to load local module "${name}" from ${file}. Cause: ${causeText(cause)}`,
      { cause },
    );
  }

  const imported: { default?: unknown } & Record<string, unknown> = value as typeof imported; // boundary: a dynamic import() result is untyped

  const definition: unknown = imported.default ?? imported;
  const checked = withInferredModuleName(definition, name);
  validateGwenModule(checked, file);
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
