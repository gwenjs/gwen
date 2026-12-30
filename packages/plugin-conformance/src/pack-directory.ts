import { chmod, cp, readdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";

async function makeWritable(directory: string): Promise<void> {
  await chmod(directory, 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) await makeWritable(path.join(directory, entry.name));
  }
}

/** Removes a temp folder, also when its copy kept a read-only directory of the package. */
export async function removeFolder(folder: string): Promise<void> {
  // `rm` rejects at its first error while its other removals still run: unlock first, remove once.
  try {
    await makeWritable(folder);
  } catch (error) {
    // An absent folder has nothing to unlock.
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  await rm(folder, { recursive: true, force: true });
}

/**
 * Where npm packs: a copy in `scratch` without the root `node_modules` and `.git`, so that npm does
 * not read the installed tree. It is the package root when a copy could change the list (bundled
 * dependencies; without `files`, ignore files outside the package) or cannot be made.
 */
export async function packDirectory(context: PackageContext, scratch: string): Promise<string> {
  const { manifest } = context;
  if (!isRecord(manifest) || !Array.isArray(manifest.files)) return context.root;
  if ("bundleDependencies" in manifest || "bundledDependencies" in manifest) return context.root;
  const copy = path.join(scratch, "package");
  try {
    const root = await realpath(context.root);
    const left = [path.join(root, "node_modules"), path.join(root, ".git")];
    const filter = (source: string) => !left.includes(source);
    await cp(root, copy, { recursive: true, verbatimSymlinks: true, filter });
    return copy;
  } catch {
    // What the copy cannot read (a FIFO, a locked file), npm may not need.
    await removeFolder(copy);
    return context.root;
  }
}
