import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = /\.(?:ts|tsx|mts|cts)$/;
const DECLARATION = /\.d\.(?:ts|mts|cts)$/;
const INDEX = /^index\.(?:ts|tsx|mts|cts)$/;
const SKIPPED = new Set(["node_modules", "dist"]);

/** A statement that only re-exports from a relative specifier. */
const REEXPORT =
  /^export\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s+(["'])\.{1,2}(?:\/[^"']*)?\1$/;

function withoutComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/**
 * True when the whole file is made of `export ... from "./x"` statements and nothing else.
 * @param {string} text
 */
function onlyInternalReexports(text) {
  const statements = withoutComments(text)
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return statements.length > 0 && statements.every((part) => REEXPORT.test(part));
}

function sourceFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) found.push(...sourceFiles(join(dir, entry.name)));
    } else if (SOURCE.test(entry.name) && !DECLARATION.test(entry.name)) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

/**
 * The production files under `packages/*\/src` made only of re-exports of files of their own
 * package, except the files named `index`.
 * @param {string} root repository root
 * @returns {string[]} repo-relative paths, sorted
 */
export function findShims(root) {
  const packages = join(root, "packages");
  const found = [];
  for (const pkg of existsSync(packages) ? readdirSync(packages) : []) {
    const src = join(packages, pkg, "src");
    if (!existsSync(src)) continue;
    for (const file of sourceFiles(src)) {
      const rel = file.slice(root.length + 1).replaceAll("\\", "/");
      if (INDEX.test(rel.slice(rel.lastIndexOf("/") + 1))) continue;
      if (onlyInternalReexports(readFileSync(file, "utf8"))) found.push(rel);
    }
  }
  return found.sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const shims = findShims(process.cwd());
  for (const shim of shims) console.log(shim);
  process.exitCode = shims.length === 0 ? 0 : 1;
}
