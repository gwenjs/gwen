/**
 * What the guard reads of an installed package: its `package.json`, found as Node finds it from
 * the root, and its `./module` entry on demand. There is no table of package names.
 *
 * The core build of a package is `meta.coreBuild.id` of the default export of that entry.
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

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

/** The folder and `package.json` of `name` as Node finds them: from `root` up. */
function findPackage(root: string, name: string): { dir: string; manifest: unknown } | null {
  for (let at = root; ; at = dirname(at)) {
    const dir = join(at, "node_modules", ...name.split("/"));
    const file = join(dir, "package.json");
    // Asked first: a read that fails builds an error on each folder, for each absent name.
    if (existsSync(file))
      return { dir: realpathSync(dir), manifest: JSON.parse(readFileSync(file, "utf-8")) };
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
  return import(pathToFileURL(join(dir, picked)).href);
}

function installedPackage(dir: string, manifest: unknown): InstalledPackage {
  let loaded: Promise<unknown> | undefined;
  return { folder: dir, manifest, entry: () => (loaded ??= importEntry(dir, manifest)) };
}

function declaredBuild(mod: unknown): string | null {
  const exported = field(mod, "default") ?? mod;
  const id = field(field(field(exported, "meta"), "coreBuild"), "id");
  if (typeof id !== "string" || id === LIGHT_BUILD) return null;
  return id;
}

/**
 * Lookup bound to one project root. A package that exists is read once per lookup: the answer
 * is kept, so a later change under `node_modules` is not seen. An absent package is not kept.
 */
export function createPackageBuildLookup(root: string): PackageBuildLookup {
  const kept = new Map<string, InstalledPackage>();
  const packageOf = (name: string, from = root): InstalledPackage | null => {
    const key = `${from}\0${name}`;
    const known = kept.get(key);
    if (known !== undefined) return known;
    const found = findPackage(from, name) ?? (from === root ? null : findPackage(root, name));
    if (found === null) return null;
    const installed = installedPackage(found.dir, found.manifest);
    kept.set(key, installed);
    return installed;
  };
  return {
    packageOf,
    async buildOf(spec) {
      const name = bareName(spec);
      if (name === null) return null;
      const found = packageOf(name);
      return found === null ? null : declaredBuild(await found.entry());
    },
  };
}
