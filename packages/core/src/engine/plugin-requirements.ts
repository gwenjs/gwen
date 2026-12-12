import type { GwenExtensionApi, GwenPlugin } from "@gwenjs/schema";

/** Runtime shape of one `requires.plugins` entry. Wider than the compile-time registry. */
export type PluginRequirementEntry =
  | string
  | { readonly name: string; readonly extensionApi: GwenExtensionApi };

export function isExtensionApi(value: unknown): value is GwenExtensionApi {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  if (!("major" in value) || !("minor" in value)) return false;
  const major = value.major;
  const minor = value.minor;
  return (
    typeof major === "number" &&
    Number.isInteger(major) &&
    major >= 1 &&
    typeof minor === "number" &&
    Number.isInteger(minor) &&
    minor >= 0
  );
}

/** A string name, or an object entry's name when its extension API is valid. */
export function requirementName(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry;
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined;
  if (!("name" in entry) || typeof entry.name !== "string") return undefined;
  if (!("extensionApi" in entry) || !isExtensionApi(entry.extensionApi)) return undefined;
  return entry.name;
}

// The compile-time registry is augmented by plugins; the registry itself must not depend on which packages are loaded.
export function requiredPlugins(plugin: GwenPlugin): readonly PluginRequirementEntry[] {
  const entries: readonly PluginRequirementEntry[] = plugin.requires?.plugins ?? [];
  return entries;
}
