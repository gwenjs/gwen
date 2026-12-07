#!/usr/bin/env node
/**
 * Count installed copies of each framework package in a pnpm layout.
 * Exit 0 when each one has exactly one copy. Otherwise exit 1 and name it.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const generated = readFileSync(
  path.join(repoRoot, "packages/schema/src/framework-ranges.generated.ts"),
  "utf8",
);
const FRAMEWORK_PACKAGES = [...generated.matchAll(/"(@gwenjs\/[^"]+)":/g)].map(
  (match) => match[1] ?? "",
);

/**
 * One count per framework package. A copy is a package dir under `.pnpm/<id>/node_modules`.
 * Two peer-hash dirs of one version count as two.
 * @param {string} root
 * @returns {Map<string, number>}
 */
export function countFrameworkCopies(root) {
  /** @type {Map<string, number>} */
  const counts = new Map(FRAMEWORK_PACKAGES.map((name) => [name, 0]));
  const pnpm = path.join(root, "node_modules", ".pnpm");
  if (!existsSync(pnpm)) return counts;
  for (const entry of readdirSync(pnpm, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const scope = path.join(pnpm, entry.name, "node_modules", "@gwenjs");
    if (!existsSync(scope)) continue;
    for (const pkg of readdirSync(scope, { withFileTypes: true })) {
      const name = `@gwenjs/${pkg.name}`;
      if (!counts.has(name)) continue;
      const dir = path.join(scope, pkg.name);
      if (!existsSync(path.join(dir, "package.json"))) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return counts;
}

function main() {
  const dir = process.argv[2];
  if (dir === undefined || dir.length === 0) {
    console.error("no framework package");
    process.exit(1);
  }
  const counts = countFrameworkCopies(path.resolve(dir));
  const present = [...counts.values()].some((count) => count > 0);
  if (!present) {
    console.error("no framework package");
    process.exit(1);
  }
  let failed = false;
  for (const [name, count] of counts) {
    if (count === 1) continue;
    console.error(`${name} has ${count} copies`);
    failed = true;
  }
  process.exit(failed ? 1 : 0);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) main();
