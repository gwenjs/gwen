#!/usr/bin/env node
/**
 * Explain which unit owns a path, the rules on what it may import, and the record of each.
 *
 * Run: node scripts/arch-explain.mjs [--root <dir>] <path>
 * Exit 0: labelled lines on stdout. Line 1 is `unit: <id>`.
 * Exit 1: no unit owns the path, the map is missing or invalid, or an applied record is not one file.
 * Exit 2: usage (zero paths, several paths, unknown option).
 *
 * root defaults to the repository that contains this script, not the working directory.
 * A relative path resolves against the working directory, then against root.
 * Root and the working directory are realpath'd first.
 * `no unit owns` prints that normalised path (`../x`, never the raw argument).
 * A path that leaves the root and does not start with `.` is tried once as written,
 * relative to root, so a Unit.path from another directory still resolves.
 * A crate prints no rule block. Only applied rules are checked.
 */

import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { layerIndex, layersRuleOf, unitOfFile } from "./arch-map.mjs";

const USAGE = "node scripts/arch-explain.mjs [--root <dir>] <path>";
const MAP = "architecture/map.json";

function fail(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function parseArgs(argv) {
  /** @type {string | null} */
  let root = null;
  /** @type {string[]} */
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("-")) return null;
      root = value;
      continue;
    }
    if (arg.startsWith("-")) return null;
    paths.push(arg);
  }
  return paths.length === 1 ? { root, path: paths[0] } : null;
}

function posix(path) {
  return path.split(sep).join("/");
}

function canonical(abs) {
  /** @type {string[]} */
  const missing = [];
  let cursor = resolve(abs);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    missing.push(basename(cursor));
    cursor = parent;
  }
  const base = existsSync(cursor) ? realpathSync(cursor) : cursor;
  return missing.length === 0 ? base : join(base, ...missing.reverse());
}

function escaped(path) {
  return path === ".." || path.startsWith("../");
}

function inputPath(rootAbs, cwdAbs, raw) {
  const abs = isAbsolute(raw) ? raw : join(cwdAbs, raw);
  const rel = posix(relative(rootAbs, canonical(abs)));
  return rel === "" ? "." : rel;
}

function loadMap(rootAbs) {
  const file = join(rootAbs, MAP);
  if (!existsSync(file)) fail(1, `${MAP} is missing`);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    fail(1, `${MAP} is invalid`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    fail(1, `${MAP} is invalid`);
  return {
    units: Array.isArray(parsed.units) ? parsed.units : [],
    rules: Array.isArray(parsed.rules) ? parsed.rules : [],
  };
}

function recordNames(rootAbs, record) {
  const dir = join(rootAbs, "internals-docs/adr");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith(`${record}-`));
}

function recordError(record, names) {
  if (names.length === 0) return `record ${record} matches no file`;
  if (names.length === 2) return `record ${record} matches two files`;
  if (names.length > 2) return `record ${record} matches ${names.length} files`;
  return null;
}

function titleOf(rootAbs, name) {
  const first = (
    readFileSync(join(rootAbs, "internals-docs/adr", name), "utf8").split("\n")[0] ?? ""
  ).replace(/\r$/, "");
  return first.startsWith("# ") ? first.slice(2) : first;
}

function appliedRules(unit, rules) {
  if (unit.kind === "crate") return [];
  const names =
    rules.find((rule) => rule.kind === "names" && rule.from === unit.id) ??
    rules.find((rule) => rule.kind === "names" && !Object.hasOwn(rule, "from")) ??
    null;
  return rules.filter(
    (rule) =>
      (rule.kind === "edge" && rule.from === unit.id) ||
      (rule.kind === "forbidden-specifier" && rule.from === unit.id) ||
      (rule.kind === "identifiers" && rule.from === unit.id) ||
      (rule.kind === "forbidden-name" && rule.from === unit.id) ||
      rule.kind === "relative-import" ||
      rule === names,
  );
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null || args.path === undefined) fail(2, USAGE);
  const rootAbs = realpathSync(args.root ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const cwdAbs = realpathSync(process.cwd());
  const loaded = loadMap(rootAbs);
  let input = inputPath(rootAbs, cwdAbs, args.path);
  if (escaped(input) && !isAbsolute(args.path) && !args.path.startsWith(".")) {
    const asRoot = args.path.replaceAll("\\", "/").replace(/^\.\//, "");
    if (!escaped(asRoot)) input = asRoot;
  }
  const id = unitOfFile(loaded, input);
  const unit = id === null ? null : (loaded.units.find((item) => item.id === id) ?? null);
  if (unit === null) fail(1, `no unit owns ${input}`);
  const rules = appliedRules(unit, loaded.rules);
  /** @type {Map<string, string[]>} */
  const found = new Map();
  for (const rule of rules) {
    const names = recordNames(rootAbs, rule.record);
    const error = recordError(rule.record, names);
    if (error) fail(1, error);
    found.set(rule, names);
  }
  /** @type {string[]} */
  const lines = [
    `unit: ${unit.id}`,
    `kind: ${unit.kind}`,
    `path: ${unit.path}`,
    `role: ${unit.role}`,
    `input: ${input}`,
  ];
  const layered = layersRuleOf(loaded.rules, unit.id);
  const layer = layered ? layered.layers?.[layerIndex(layered, unit.path, input)] : undefined;
  if (layer) lines.push(`layer: ${layer.name}`);
  if (unit.kind === "crate") lines.push("no dependency rule applies");
  for (const rule of rules) {
    const names = found.get(rule) ?? [];
    lines.push(`rule: ${rule.id}`, `kind: ${rule.kind}`);
    if (rule.kind === "edge" || rule.kind === "names") {
      let allow = Array.isArray(rule.allow) ? rule.allow : [];
      if (rule.kind === "names" && rule.from !== unit.id) {
        const edge = rules.find((item) => item.kind === "edge" && item.from === unit.id);
        allow = edge && Array.isArray(edge.allow) ? edge.allow : [];
      }
      lines.push(`allow: ${allow.length === 0 ? "none" : allow.join(", ")}`);
    }
    if (rule.kind === "identifiers") {
      const words = Array.isArray(rule.words) ? rule.words : [];
      const allow = Array.isArray(rule.allow) ? rule.allow : [];
      lines.push(
        `words: ${words.join(", ")}`,
        `allow: ${allow.length === 0 ? "none" : allow.join(", ")}`,
      );
    }
    if (rule.kind === "forbidden-name") lines.push(`name: ${rule.name}`);
    lines.push(
      `scope: ${rule.scope === "test" ? "from tests and bench only" : "all"}`,
      `record: ${rule.record} internals-docs/adr/${names[0]} ${titleOf(rootAbs, names[0] ?? "")}`,
    );
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) main();
