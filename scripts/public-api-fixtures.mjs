import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Paths of `public-api.fixture.ts` under `<packagesDir>/<package>/src`, relative to `packagesDir`.
 * @param {string} packagesDir
 * @returns {string[]}
 */
export function scanPublicApiFixtures(packagesDir) {
  /** @type {string[]} */
  const found = [];
  let packages;
  try {
    packages = readdirSync(packagesDir, { withFileTypes: true });
  } catch (error) {
    if (isEnoent(error)) return [];
    throw error;
  }
  for (const pkg of packages) {
    if (!pkg.isDirectory()) continue;
    collect(join(packagesDir, pkg.name, "src"), packagesDir, found);
  }
  found.sort();
  return found;
}

/**
 * @param {string} dir
 * @param {string} root
 * @param {string[]} found
 */
function collect(dir, root, found) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (isEnoent(error)) return;
    throw error;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collect(full, root, found);
    } else if (entry.isFile() && entry.name === "public-api.fixture.ts") {
      found.push(relative(root, full).split(sep).join("/"));
    }
  }
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isEnoent(error) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
