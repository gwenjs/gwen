/**
 * The npm package a file belongs to: the last `node_modules/<name>/` segment of its path, else the
 * nearest `package.json` (a workspace package linked by its real path).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { pathWithoutQuery } from "../pipeline/parse.js";

const MARK = "/node_modules/";

function fromNodeModules(file: string): string | undefined {
  const at = file.lastIndexOf(MARK);
  if (at < 0) return undefined;
  const parts = file.slice(at + MARK.length).split("/");
  const first = parts[0];
  if (first === undefined || first === "") return undefined;
  if (!first.startsWith("@")) return first;
  const second = parts[1];
  return second === undefined ? undefined : `${first}/${second}`;
}

/**
 * True for a file its author can rewrite: not a virtual module, not under a `node_modules/` folder.
 * A linked package is one: its source is on the disk of its author.
 */
export function isAuthored(file: string): boolean {
  return !file.startsWith("\0") && !`/${file.split("\\").join("/")}`.includes(MARK);
}

function nameIn(manifest: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
    if (typeof parsed !== "object" || parsed === null || !("name" in parsed)) return undefined;
    return typeof parsed.name === "string" ? parsed.name : undefined;
  } catch {
    return undefined;
  }
}

/** A lookup with one cache entry per directory. `undefined`: no package found. */
export function createPackageLookup(): (file: string) => string | undefined {
  const byDir = new Map<string, string | undefined>();
  const ofDir = (dir: string): string | undefined => {
    if (byDir.has(dir)) return byDir.get(dir);
    const manifest = join(dir, "package.json");
    const parent = dirname(dir);
    let name = existsSync(manifest) ? nameIn(manifest) : undefined;
    if (name === undefined && parent !== dir) name = ofDir(parent);
    byDir.set(dir, name);
    return name;
  };
  return (file) => {
    const normal = file.split("\\").join("/");
    return fromNodeModules(normal) ?? ofDir(dirname(file));
  };
}

/**
 * True for a module of an installed package: under `node_modules/`, or outside the game folder
 * `root` and of another package. A virtual module, and a file with no package, are not one.
 */
export function isPackageModule(
  id: string,
  root: string,
  packageOf: (file: string) => string | undefined,
): boolean {
  if (id.startsWith("\0")) return false;
  const file = pathWithoutQuery(id);
  const inner = relative(root, file).split("\\").join("/");
  if (!inner.startsWith("..") && !isAbsolute(inner)) return `/${inner}`.includes(MARK);
  if (file.split("\\").join("/").includes(MARK)) return true;
  const owner = packageOf(file);
  return owner !== undefined && owner !== packageOf(join(root, "package.json"));
}
