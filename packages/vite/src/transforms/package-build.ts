/**
 * Core build a package declares, read from its `./module` entry on demand.
 *
 * The build is `meta.coreBuild.id` of the default export of `<root>/node_modules/<pkg>`'s
 * `./module` entry. There is no table of package names.
 */

import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { AppErrorCodes, resolveModuleEntry } from "@gwenjs/app/resolve";
import { GwenError } from "@gwenjs/schema";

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

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isMissingEntry(error: unknown): boolean {
  return error instanceof GwenError && error.code === AppErrorCodes.MODULE_ENTRY_MISSING;
}

/** True when `<root>/node_modules/<name>/package.json` lists a `./module` export. */
function hasModuleExport(root: string, name: string): boolean {
  const dir = join(root, "node_modules", ...name.split("/"));
  try {
    const pkg: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf-8"));
    const exp =
      typeof pkg === "object" && pkg !== null && "exports" in pkg ? pkg.exports : undefined;
    return (
      typeof exp === "object" && exp !== null && "./module" in exp && exp["./module"] !== undefined
    );
  } catch (error) {
    if (isMissingFile(error)) return false;
    throw error;
  }
}

/**
 * Entry path of `name`, or `null` when the package or its `./module` export is absent.
 * The export is checked first: the app raises its entry-missing error with a hint that reads a
 * build-time define, which a source build of the app does not have.
 */
function entryOf(root: string, name: string): string | null {
  if (!hasModuleExport(root, name)) return null;
  try {
    return resolveModuleEntry(root, name);
  } catch (error) {
    if (isMissingEntry(error)) return null;
    throw error;
  }
}

async function declaredBuild(entry: string): Promise<string | null> {
  const mod: unknown = await import(pathToFileURL(entry).href);
  const fallback =
    typeof mod === "object" && mod !== null && "default" in mod ? mod.default : undefined;
  const exported = fallback ?? mod;
  // `defineGwenModule` returns a function that carries `meta`, so the export may be either.
  const isModule =
    (typeof exported === "object" && exported !== null) || typeof exported === "function";
  const meta = isModule && "meta" in exported ? exported.meta : undefined;
  const build =
    typeof meta === "object" && meta !== null && "coreBuild" in meta ? meta.coreBuild : undefined;
  const id = typeof build === "object" && build !== null && "id" in build ? build.id : undefined;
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
