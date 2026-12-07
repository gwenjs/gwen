#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const MAP = "architecture/map.json";
const PAGE = "internals-docs/structure.md";
const WRITE = "node scripts/arch-map.mjs --write";

function packagePaths(root) {
  const dir = join(root, "packages");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => {
      const abs = join(dir, name);
      return statSync(abs).isDirectory() && existsSync(join(abs, "package.json"));
    })
    .map((name) => `packages/${name}`)
    .sort();
}

function cratePaths(root) {
  const file = join(root, "Cargo.toml");
  if (!existsSync(file)) return [];
  const matched = readFileSync(file, "utf8").match(
    /\[workspace\][^\[]*?members\s*=\s*\[([\s\S]*?)\]/,
  );
  if (!matched) return [];
  return [...matched[1].matchAll(/"([^"]+)"/g)].map((found) => found[1]).sort();
}

function hasFile(root, rel) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return false;
  const stack = [abs];
  while (stack.length > 0) {
    const current = stack.pop();
    if (statSync(current).isFile()) return true;
    if (!statSync(current).isDirectory()) continue;
    for (const name of readdirSync(current)) stack.push(join(current, name));
  }
  return false;
}

function errorsFor(root, units) {
  const errors = [];
  const seen = new Set();
  const byPath = new Map();
  for (const unit of units) {
    if (seen.has(unit.id)) errors.push(`duplicate unit id ${unit.id}`);
    else seen.add(unit.id);
    const ids = byPath.get(unit.path) ?? [];
    ids.push(unit.id);
    byPath.set(unit.path, ids);
  }
  for (const [path, ids] of byPath) {
    if (ids.length > 1) errors.push(`${path} is covered by more than one unit: ${ids.join(", ")}`);
  }
  for (const path of packagePaths(root)) {
    if (!byPath.has(path)) errors.push(`unlisted package: ${path}`);
  }
  for (const path of cratePaths(root)) {
    if (!byPath.has(path)) errors.push(`unlisted crate: ${path}`);
  }
  for (const unit of units) {
    if (!hasFile(root, unit.path))
      errors.push(`unit ${unit.id}: path ${unit.path} contains no file`);
  }
  return errors;
}

function render(units) {
  const lines = [
    "<!-- Do not edit. Source: architecture/map.json. Regenerate: node scripts/arch-map.mjs --write -->",
    "",
    "# Repository structure",
    "",
  ];
  for (const kind of ["package", "crate"]) {
    lines.push(kind === "package" ? "## Packages" : "## Crates", "");
    const rows = units
      .filter((unit) => unit.kind === kind)
      .sort((a, b) => a.path.localeCompare(b.path));
    for (const unit of rows) lines.push(`- \`${unit.id}\` \`${unit.path}\` ${unit.role}`);
    lines.push("");
  }
  return lines.join("\n");
}

function main() {
  const root = process.cwd();
  const mapPath = join(root, MAP);
  if (!existsSync(mapPath)) {
    process.stderr.write(`${MAP} is missing\n`);
    process.exit(1);
  }
  const parsed = JSON.parse(readFileSync(mapPath, "utf8"));
  const units = Array.isArray(parsed.units) ? parsed.units : [];
  const errors = errorsFor(root, units);
  if (errors.length > 0) {
    process.stderr.write(`${errors.join("\n")}\n`);
    process.exit(1);
  }
  const page = render(units);
  const pagePath = join(root, PAGE);
  if (process.argv[2] === "--write") {
    mkdirSync(dirname(pagePath), { recursive: true });
    writeFileSync(pagePath, page);
    return;
  }
  if (!existsSync(pagePath)) {
    process.stderr.write(`${PAGE} is missing; run ${WRITE}\n`);
    process.exit(1);
  }
  if (readFileSync(pagePath, "utf8") !== page) {
    process.stderr.write(`${PAGE} differs from the render; run ${WRITE}\n`);
    process.exit(1);
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) main();
