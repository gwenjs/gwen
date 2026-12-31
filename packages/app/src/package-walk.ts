/**
 * @file Where Node looks for a package from a folder. Reads the file system only.
 */

import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

/** `from` and every folder above it, nearest first. */
export function foldersUp(from: string): string[] {
  const parent = path.dirname(from);
  return parent === from ? [from] : [from, ...foldersUp(parent)];
}

/** The real path of `root`, or its absolute path when it does not exist. */
export function realFolder(root: string): string {
  return existsSync(root) ? realpathSync(root) : path.resolve(root);
}

/**
 * `<folder>/node_modules/<name>` of the first folder up from `from` where it has a `package.json`.
 * Symbolic links are not followed: the caller takes the real path.
 */
export function packageFolder(from: string, name: string): string | undefined {
  for (const folder of foldersUp(from)) {
    const dir = path.join(folder, "node_modules", name);
    if (existsSync(path.join(dir, "package.json"))) return dir;
  }
  return undefined;
}
