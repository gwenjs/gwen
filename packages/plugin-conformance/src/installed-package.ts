import path from "node:path";
import { isRecord } from "./json.js";
import { readTextIfPresent } from "./source-files.js";

/**
 * One `node_modules/<pkg>/package.json` lookup.
 * `"absent"` — the file is not there.
 * `"unparsed"` — the file is there and `JSON.parse` rejects it.
 * `"found"` — the parsed JSON value, and the directory that holds that `package.json`.
 */
export type InstalledPackage =
  | { readonly kind: "absent" }
  | { readonly kind: "unparsed" }
  | { readonly kind: "found"; readonly manifest: unknown; readonly directory: string };

/** Node's order of `*` patterns: the longest part before the `*`, then the longest key. */
export function bySpecificity(left: string, right: string): number {
  return right.indexOf("*") - left.indexOf("*") || right.length - left.length;
}

export function matchesPattern(key: string, subpath: string): boolean {
  const [prefix = "", suffix, more] = key.split("*");
  if (suffix === undefined || more !== undefined) return false;
  return subpath.length >= key.length && subpath.startsWith(prefix) && subpath.endsWith(suffix);
}

/**
 * Whether `rest`, the segments after the package name, is an entry of the `exports` of `manifest`,
 * matched as Node does: an exact key, else the closest `*` pattern, and a `null` target is no entry.
 * A string, conditions only or no `exports` give the root only.
 */
export function hasEntry(manifest: unknown, rest: readonly string[]): boolean {
  const subpath = [".", ...rest].join("/");
  const map = isRecord(manifest) ? manifest.exports : undefined;
  if (!isRecord(map) || !Object.keys(map).some((key) => key.startsWith("."))) {
    return rest.length === 0;
  }
  if (Object.hasOwn(map, subpath) && !subpath.includes("*")) return map[subpath] !== null;
  const patterns = Object.keys(map).filter((key) => matchesPattern(key, subpath));
  const [closest] = patterns.sort(bySpecificity);
  return closest !== undefined && map[closest] !== null;
}

/** Non-empty `gwen.hookNamespace` string of an installed manifest, or `undefined`. */
export function installedHookNamespace(manifest: unknown): string | undefined {
  if (!isRecord(manifest)) return undefined;
  const gwen = manifest.gwen;
  if (!isRecord(gwen)) return undefined;
  const value = gwen.hookNamespace;
  if (typeof value !== "string" || value.length === 0) return undefined;
  return value;
}

/** Read `node_modules/<pkg>/package.json` in `directory` only. Ancestors are not walked. */
async function readInstalledPackage(directory: string, pkg: string): Promise<InstalledPackage> {
  const pkgDir = path.join(directory, "node_modules", pkg);
  const text = await readTextIfPresent(path.join(pkgDir, "package.json"));
  if (text === undefined) return { kind: "absent" };
  try {
    const manifest: unknown = JSON.parse(text);
    return { kind: "found", manifest, directory: pkgDir };
  } catch {
    return { kind: "unparsed" };
  }
}

/**
 * Resolve `pkg` the way Node resolves `node_modules`: start at `root`, then each ancestor,
 * and stop at the filesystem root.
 */
export async function resolveInstalledPackage(
  root: string,
  pkg: string,
): Promise<InstalledPackage> {
  let directory = path.resolve(root);
  for (;;) {
    const installed = await readInstalledPackage(directory, pkg);
    if (installed.kind !== "absent") return installed;
    const parent = path.dirname(directory);
    if (parent === directory) return { kind: "absent" };
    directory = parent;
  }
}
