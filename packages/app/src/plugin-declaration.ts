import { GwenError, type PluginDeclaration } from "@gwenjs/schema";
import { AppErrorCodes } from "./error-codes";
import { isPlainRecord } from "./merge";

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Same rule as the runtime check of core: `major` is an integer >= 1, `minor` an integer >= 0. */
function isExtensionApi(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const { major, minor } = value;
  return (
    typeof major === "number" &&
    Number.isInteger(major) &&
    major >= 1 &&
    typeof minor === "number" &&
    Number.isInteger(minor) &&
    minor >= 0
  );
}

/** `requires.plugins` holds names or `{ name, extensionApi }` extension objects. */
function isPluginRequirementList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === "string" ||
        (isPlainRecord(item) && typeof item.name === "string" && isExtensionApi(item.extensionApi)),
    )
  );
}

function isRequires(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const { plugins, services, optional } = value;
  return (
    (plugins === undefined || isPluginRequirementList(plugins)) &&
    (services === undefined || isStringList(services)) &&
    (optional === undefined || isStringList(optional))
  );
}

export function isPluginDeclaration(value: unknown): value is PluginDeclaration {
  if (!isPlainRecord(value)) return false;
  if (typeof value.src !== "string") return false;
  if (value.src.length === 0) return false;
  if ("export" in value && typeof value.export !== "string") return false;
  if ("name" in value && (typeof value.name !== "string" || value.name.length === 0)) return false;
  if (value.requires !== undefined && !isRequires(value.requires)) return false;
  if (value.provides !== undefined && !isStringList(value.provides)) return false;
  if ("devOnly" in value && value.devOnly !== undefined && value.devOnly !== true) return false;
  return true;
}

/** A non-empty `gwen.config` key, or a plain map of option fields to non-empty keys. */
export function isOptionsFrom(value: unknown): boolean {
  if (typeof value === "string") return value.length > 0;
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((key) => nonEmptyString(value[key]));
}

function nonEmptyString(value: unknown): boolean {
  return typeof value === "string" && value.length > 0;
}

/**
 * Keeps every field of the declaration. Drops an explicit `options: undefined` or
 * `optionsFrom: undefined` so the stored row matches an absent field.
 */
export function storedPluginDeclaration(value: PluginDeclaration): PluginDeclaration {
  if (value.options !== undefined && value.optionsFrom !== undefined) return value;
  const stored: PluginDeclaration = { ...value };
  if (stored.options === undefined) delete stored.options;
  if (stored.optionsFrom === undefined) delete stored.optionsFrom;
  return stored;
}

function notDeclarative(composable: string, what: string, hint: string): GwenError {
  return new GwenError(AppErrorCodes.PLUGIN_NOT_DECLARATIVE, what, {
    composable,
    hint: __GWEN_DEV__ ? hint : undefined,
  });
}

function jsonRoundTripEquals(value: unknown): boolean {
  try {
    const encoded = JSON.stringify(value);
    if (typeof encoded !== "string") return false;
    const parsed: unknown = JSON.parse(encoded);
    return sameJsonValue(parsed, value);
  } catch {
    return false;
  }
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!sameJsonValue(left[index], right[index])) return false;
    }
    return true;
  }
  if (!isPlainRecord(left) || !isPlainRecord(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    if (!sameJsonValue(left[key], right[key])) return false;
  }
  return true;
}

/**
 * The one check of a plugin declaration, for `kit.addPlugin` and for the config keys that hold
 * declarations (`plugins`, `logger.providers`).
 *
 * @param shape - First sentence of the error when `value` is not a declaration at all.
 * @throws {GwenError} `APP:PLUGIN_NOT_DECLARATIVE` when `value` is not a declaration, its `options`
 *   are not JSON, it has both `options` and `optionsFrom`, or its `optionsFrom` is malformed.
 */
export function checkPluginDeclaration(
  value: unknown,
  composable: string,
  shape: string,
): PluginDeclaration {
  if (!isPluginDeclaration(value)) {
    throw notDeclarative(
      composable,
      shape,
      "Declare the package and its export instead of passing a plugin instance or factory.",
    );
  }
  if ("options" in value && value.options !== undefined && !jsonRoundTripEquals(value.options)) {
    throw notDeclarative(
      composable,
      `Plugin declaration "${value.src}" has options that are not JSON-serializable.`,
      "Pass JSON data only: objects, arrays, strings, finite numbers, booleans, and null.",
    );
  }
  if (value.options !== undefined && value.optionsFrom !== undefined) {
    throw notDeclarative(
      composable,
      `Plugin declaration "${value.src}" has both options and optionsFrom.`,
      "Use options for fixed JSON data, or optionsFrom for a gwen.config key, not both.",
    );
  }
  if (value.optionsFrom !== undefined && !isOptionsFrom(value.optionsFrom)) {
    throw notDeclarative(
      composable,
      `Plugin declaration "${value.src}" has an optionsFrom that is not a non-empty string or a map of non-empty strings.`,
      "Pass a gwen.config key, or a map from option field to gwen.config key.",
    );
  }
  return value;
}
