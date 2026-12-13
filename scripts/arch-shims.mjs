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

function braced(text, open) {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    else if (text[at] === "}" && (depth -= 1) === 0) return text.slice(open, at + 1);
  }
  return text.slice(open);
}

/**
 * The files `build.lib.entry` of a package's vite config names, relative to the package.
 * @param {string} config
 */
function viteEntries(config) {
  const lib = config.search(/\blib\s*:/);
  const key = lib < 0 ? -1 : config.slice(lib).search(/\bentry\s*:/);
  if (key < 0) return [];
  const value = config.slice(lib + key).replace(/^entry\s*:\s*/, "");
  const region = value.startsWith("{") ? braced(value, 0) : value.split(/\n\s*\w+\s*:/)[0];
  return [...region.matchAll(/["'](?:\.\/)?(src\/[^"']+)["']/g)].map((found) => found[1]);
}

/** The files the `entries` layer of `architecture/map.json` names, relative to the repo. */
function mapEntries(root) {
  const file = join(root, "architecture/map.json");
  if (!existsSync(file)) return [];
  const map = JSON.parse(readFileSync(file, "utf8"));
  const where = new Map((map.units ?? []).map((unit) => [unit.id, unit.path]));
  const found = [];
  for (const rule of map.rules ?? []) {
    if (rule.kind !== "layers" || !where.has(rule.unit)) continue;
    for (const layer of rule.layers ?? [])
      if (layer.name === "entries")
        for (const path of layer.paths) found.push(`${where.get(rule.unit)}/src/${path}`);
  }
  return found;
}

/**
 * The production files under `packages/*\/src` made only of re-exports of files of their own
 * package, and that no entry names: not an `index`, not a `build.lib.entry` of the package's
 * vite config, not a file of the `entries` layer of `architecture/map.json`.
 * @param {string} root repository root
 * @returns {string[]} repo-relative paths, sorted
 */
export function findShims(root) {
  const packages = join(root, "packages");
  const entries = new Set(mapEntries(root));
  const found = [];
  for (const pkg of existsSync(packages) ? readdirSync(packages) : []) {
    const src = join(packages, pkg, "src");
    if (!existsSync(src)) continue;
    const config = join(packages, pkg, "vite.config.ts");
    if (existsSync(config))
      for (const rel of viteEntries(readFileSync(config, "utf8")))
        entries.add(`packages/${pkg}/${rel}`);
    for (const file of sourceFiles(src)) {
      const rel = file.slice(root.length + 1).replaceAll("\\", "/");
      if (INDEX.test(rel.slice(rel.lastIndexOf("/") + 1)) || entries.has(rel)) continue;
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
