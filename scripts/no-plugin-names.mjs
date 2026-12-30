#!/usr/bin/env node
// Fails when a framework source names an official plugin.
// Usage: node scripts/no-plugin-names.mjs [root]
// Reads packages/<pkg>/src for every package but the skipped ones. Prints one
// `packages/<pkg>/src/<file>:<line>` per hit and exits 1, else exits 0.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Packages that name plugins by design: the contracts and the conformance kit. */
const SKIPPED = new Set(["schema", "plugin-conformance"]);
const SOURCE = /\.(?:[cm]?[jt]s|tsx)$/;
const PLUGINS =
  "input|renderer-html|renderer-three|renderer-canvas|camera2d|camera3d|audio|assets|inspector|sprite|platformer-2d";

/** Named on any line, a comment included. */
const ANYWHERE = [new RegExp(`@gwenjs/(?:${PLUGINS})(?![-\\w])`), /\bcamera[23]d\b/];
/** Named on a code line only: a comment may show a service key as an example. */
const IN_CODE = [/renderer:(?:html|three|canvas)/, /["'](?:camera3d|input|assets|audio)["']/];

/** @param {string} line */
function isComment(line) {
  const text = line.trimStart();
  return text.startsWith("//") || text.startsWith("/*") || text.startsWith("*");
}

/** @param {string} dir @returns {string[]} */
function sources(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sources(path));
    else if (SOURCE.test(entry.name)) found.push(path);
  }
  return found;
}

/**
 * @param {string} root
 * @returns {string[]} one `packages/<pkg>/src/<file>:<line>` per hit
 */
export function findPluginNames(root) {
  const hits = [];
  const packages = readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !SKIPPED.has(entry.name))
    .map((entry) => entry.name)
    .sort();
  for (const name of packages) {
    const src = join(root, "packages", name, "src");
    let files;
    try {
      files = sources(src).sort();
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    for (const file of files) {
      const rel = file
        .slice(root.length + 1)
        .split("\\")
        .join("/");
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          const patterns = isComment(line) ? ANYWHERE : [...ANYWHERE, ...IN_CODE];
          if (patterns.some((pattern) => pattern.test(line))) hits.push(`${rel}:${index + 1}`);
        });
    }
  }
  return hits;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..");
  const hits = findPluginNames(root);
  if (hits.length > 0) process.stdout.write(`${hits.join("\n")}\n`);
  process.exit(hits.length > 0 ? 1 : 0);
}
