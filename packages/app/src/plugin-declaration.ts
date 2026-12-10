import type { PluginDeclaration } from "@gwenjs/schema";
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
