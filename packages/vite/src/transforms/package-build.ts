/**
 * Core build a package declares, read from its `./module` entry on demand.
 *
 * The build is `meta.coreBuild.id` of the default export of `<root>/node_modules/<pkg>`'s
 * `./module` entry. There is no table of package names.
 */

import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveModuleEntry } from "@gwenjs/app/resolve";
import { GwenError } from "@gwenjs/schema";

/** Code `resolveModuleEntry` raises for a package with no `./module` export. */
const MODULE_ENTRY_MISSING = "APP:MODULE_ENTRY_MISSING";

/** Build with no physics. A package that declares it needs nothing from the project. */
const LIGHT_BUILD = "light";

export interface PackageBuildLookup {
  /**
   * Build the package of `spec` declares, or `null` for: a non-bare specifier, an absent
   * package, a package with no `./module` entry, a module with no declaration, or `light`.
   * An entry that throws, or a malformed `package.json`, rejects.
   */
  buildOf(spec: string): Promise<string | null>;
}

/** Package name of a bare specifier (`@s/p/sub` -> `@s/p`, `p/sub` -> `p`), else `null`. */
export function bareName(spec: string): string | null {
  if (spec === "" || spec.startsWith(".") || spec.startsWith("#") || spec.startsWith("\0")) {
    return null;
  }
  if (isAbsolute(spec) || spec.includes(":")) return null;
  const parts = spec.split("/");
  if (!spec.startsWith("@")) return parts[0] ?? null;
  const [scope, name] = parts;
  if (scope === undefined || name === undefined || name === "") return null;
  return `${scope}/${name}`;
}

function read(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

function isMissingFile(error: unknown): boolean {
  return read(error, "code") === "ENOENT";
}

function isMissingEntry(error: unknown): boolean {
  return error instanceof GwenError && error.code === MODULE_ENTRY_MISSING;
}

/** Entry path of `name`, or `null` when the package or its `./module` export is absent. */
function entryOf(root: string, name: string): string | null {
  try {
    return resolveModuleEntry(root, name);
  } catch (error) {
    if (isMissingFile(error) || isMissingEntry(error)) return null;
    throw error;
  }
}

async function declaredBuild(entry: string): Promise<string | null> {
  const mod: unknown = await import(pathToFileURL(entry).href);
  const exported = read(mod, "default") ?? mod;
  const id = read(read(read(exported, "meta"), "coreBuild"), "id");
  if (typeof id !== "string" || id === LIGHT_BUILD) return null;
  return id;
}

/**
 * Lookup bound to one project root. A package that exists is read once per lookup: the answer
 * is kept, so a later change under `node_modules` is not seen. An absent package is not kept.
 */
export function createPackageBuildLookup(root: string): PackageBuildLookup {
  const kept = new Map<string, string | null>();
  return {
    async buildOf(spec) {
      const name = bareName(spec);
      if (name === null) return null;
      const known = kept.get(name);
      if (known !== undefined) return known;
      if (kept.has(name)) return null;
      const entry = entryOf(root, name);
      if (entry === null) return null;
      const build = await declaredBuild(entry);
      kept.set(name, build);
      return build;
    },
  };
}
