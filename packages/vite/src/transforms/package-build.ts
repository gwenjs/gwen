/**
 * Core build a package declares, read from its `./module` entry on demand.
 *
 * The build is `meta.coreBuild.id` of the default export of `<root>/node_modules/<pkg>`'s
 * `./module` entry. There is no table of package names.
 * As Node does, a package is also looked for above `<root>`: `packageOf` gives what is found.
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { AppErrorCodes, importUserFile } from "@gwenjs/app/resolve";
import { GwenError } from "@gwenjs/schema";

/** Build with no physics. A package that declares it needs nothing from the project. */
const LIGHT_BUILD = "light";

export interface InstalledPackage {
  /** The real folder of the package. */
  readonly folder: string;
  /** The parsed `package.json`. */
  readonly manifest: unknown;
  /** The `./module` entry, imported once, or `undefined` when the package has none. */
  entry(): Promise<unknown>;
}

export interface PackageBuildLookup {
  /**
   * The package `name` as Node finds it from `from`, then from the root, or `null`. A
   * malformed `package.json` throws.
   */
  packageOf(name: string, from?: string): InstalledPackage | null;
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

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  // `defineGwenModule` returns a function that carries `meta`.
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

/** `value[key]`, or `undefined` when `value` holds no key. */
export function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

/** The package `name` as Node finds it: from `root` up. */
function findPackage(root: string, name: string): InstalledPackage | null {
  for (let at = root; ; at = dirname(at)) {
    const dir = join(at, "node_modules", ...name.split("/"));
    const file = join(dir, "package.json");
    // Asked first: a read that fails builds an error on each folder, for each absent name.
    if (existsSync(file))
      return installedPackage(realpathSync(dir), JSON.parse(readFileSync(file, "utf-8")));
    if (dirname(at) === at) return null;
  }
}

/**
 * Imports `exports["./module"]` from the real folder of the package, by the rule of
 * `resolveModuleEntry` of `@gwenjs/app`, on the manifest already read.
 */
async function importEntry(dir: string, manifest: unknown): Promise<unknown> {
  const sub = field(field(manifest, "exports"), "./module");
  const picked = typeof sub === "string" ? sub : (field(sub, "import") ?? field(sub, "default"));
  if (typeof picked !== "string") return undefined;
  const file = join(dir, picked);
  return importUserFile(file, (told, cause) => {
    const name = String(field(manifest, "name"));
    const text = told instanceof Error ? told.message : String(told);
    return new GwenError(
      AppErrorCodes.MODULE_LOAD_FAILED,
      `Failed to load the module of the package "${name}", ${file}. Cause: ${text}`,
      { cause },
    );
  });
}

function installedPackage(dir: string, manifest: unknown): InstalledPackage {
  let loaded: Promise<unknown> | undefined;
  return { folder: dir, manifest, entry: () => (loaded ??= importEntry(dir, manifest)) };
}

function declaredBuild(mod: unknown): string | null {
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
  const packages = new Map<string, InstalledPackage>();
  const packageOf = (name: string, from = root): InstalledPackage | null => {
    const key = `${from}\0${name}`;
    const installed =
      packages.get(key) ??
      findPackage(from, name) ??
      (from === root ? null : findPackage(root, name));
    if (installed !== null) packages.set(key, installed);
    return installed;
  };
  return {
    packageOf,
    async buildOf(spec) {
      const name = bareName(spec);
      if (name === null) return null;
      const known = kept.get(name);
      if (known !== undefined) return known;
      if (kept.has(name)) return null;
      const found = packageOf(name);
      if (found === null) return null;
      const build = declaredBuild(await found.entry());
      kept.set(name, build);
      return build;
    },
  };
}
