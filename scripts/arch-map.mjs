#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { exposeFaults } from "./arch-exposed.mjs";
import { isProductionPath } from "./move-proof-paths.mjs";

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

function recordNames(root, record) {
  const dir = join(root, "internals-docs/adr");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith(`${record}-`));
}

function cycleErrors(rules) {
  const next = new Map();
  for (const rule of rules) {
    if (rule.kind !== "edge" || rule.scope === "test") continue;
    const list = next.get(rule.from) ?? [];
    for (const target of Array.isArray(rule.allow) ? rule.allow : []) list.push(target);
    next.set(rule.from, list);
  }
  const errors = [];
  const reported = new Set();
  const color = new Map();
  const stack = [];
  const visit = (id) => {
    const state = color.get(id) ?? 0;
    if (state === 1) {
      const cycle = stack.slice(stack.indexOf(id));
      const key = cycle.slice().sort().join(" ");
      if (!reported.has(key)) {
        reported.add(key);
        errors.push(`allow cycle: ${cycle.join(", ")}`);
      }
      return;
    }
    if (state === 2) return;
    color.set(id, 1);
    stack.push(id);
    for (const target of next.get(id) ?? []) visit(target);
    stack.pop();
    color.set(id, 2);
  };
  for (const id of next.keys()) visit(id);
  return errors;
}

/** With a `roles` list: each role is in it, and only a kit may be allowed to import a kit. */
function roleErrors(units, rules, roles) {
  if (roles === undefined) return [];
  const listed = Array.isArray(roles) ? roles : [];
  const errors = units
    .filter((unit) => !listed.includes(unit.role))
    .map((unit) => `unit ${unit.id}: unknown role ${unit.role}`);
  const kits = new Set(units.filter((unit) => unit.role === "kit").map((unit) => unit.id));
  for (const rule of rules) {
    if (rule.kind !== "edge" || kits.has(rule.from)) continue;
    for (const target of Array.isArray(rule.allow) ? rule.allow : []) {
      if (kits.has(target))
        errors.push(`rule ${rule.id}: ${rule.from} must not import the kit ${target}`);
    }
  }
  return errors;
}

function errorsFor(root, units, rules = [], tracked = false, roles = undefined) {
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
  const ids = new Set(units.map((unit) => unit.id));
  const edgeCount = new Map();
  for (const rule of rules) {
    if (typeof rule.fix !== "string" || rule.fix.length === 0)
      errors.push(`rule ${rule.id}: missing fix`);
    if (rule.kind === "edge") {
      edgeCount.set(rule.from, (edgeCount.get(rule.from) ?? 0) + 1);
      if (!ids.has(rule.from)) errors.push(`rule ${rule.id}: unknown unit ${rule.from}`);
      for (const target of Array.isArray(rule.allow) ? rule.allow : []) {
        if (!ids.has(target)) errors.push(`rule ${rule.id}: unknown unit ${target}`);
      }
    }
    if (rule.kind === "forbidden-specifier") {
      const from = typeof rule.from === "string" ? rule.from : "";
      if (!ids.has(from)) errors.push(`rule ${rule.id}: unknown unit ${from}`);
      if (typeof rule.specifier !== "string" || rule.specifier.length === 0)
        errors.push(`rule ${rule.id}: empty specifier`);
    }
    if (rule.kind === "forbidden-name") {
      const from = typeof rule.from === "string" ? rule.from : "";
      if (!ids.has(from)) errors.push(`rule ${rule.id}: unknown unit ${from}`);
      if (typeof rule.name !== "string" || rule.name.length === 0)
        errors.push(`rule ${rule.id}: empty name`);
      for (const line of exposeFaults(root, rule)) errors.push(`rule ${rule.id}: ${line}`);
    }
    const found = recordNames(root, rule.record);
    if (found.length === 0) errors.push(`rule ${rule.id}: record ${rule.record} matches no file`);
    else if (found.length === 2)
      errors.push(`rule ${rule.id}: record ${rule.record} matches two files`);
    else if (found.length > 2)
      errors.push(`rule ${rule.id}: record ${rule.record} matches ${found.length} files`);
  }
  for (const unit of units) {
    if (unit.kind !== "package") continue;
    const count = edgeCount.get(unit.id) ?? 0;
    if (count === 0) errors.push(`unit ${unit.id}: no edge rule`);
    else if (count > 1) errors.push(`unit ${unit.id}: ${count} edge rules`);
  }
  const wide = [];
  const namedFrom = new Set();
  for (const rule of rules) {
    if (rule.kind !== "names") continue;
    const id = typeof rule.id === "string" ? rule.id : "";
    if (Object.hasOwn(rule, "scope")) errors.push(`rule ${id}: names rule has scope`);
    if (!Object.hasOwn(rule, "from")) wide.push(id);
    else if (namedFrom.has(rule.from)) errors.push(`rule ${id}: duplicate names from ${rule.from}`);
    else namedFrom.add(rule.from);
    if (Object.hasOwn(rule, "from") && !ids.has(rule.from))
      errors.push(`rule ${id}: unknown unit ${rule.from}`);
    for (const target of Array.isArray(rule.allow) ? rule.allow : []) {
      if (!ids.has(target)) errors.push(`rule ${id}: unknown unit ${target}`);
    }
  }
  for (const id of wide.slice(1)) errors.push(`rule ${id}: duplicate names rule`);
  errors.push(...cycleErrors(rules));
  errors.push(...layerErrors(root, units, rules, tracked));
  errors.push(...roleErrors(units, rules, roles));
  return errors;
}

function layerPrefix(path) {
  return String(path).replace(/\/+$/, "");
}

const TS_SOURCE = /\.(?:ts|tsx|mts|cts)$/;

class GitListError extends Error {}

/** Sources of the unit that git tracks: the index, never the tree. */
function trackedSources(root, unit) {
  const result = spawnSync("git", ["ls-files", "-z", "--", `${unit.path}/src`], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.error) throw new GitListError(`git ls-files failed: ${result.error.message}`);
  if (result.status !== 0)
    throw new GitListError(`not a git work tree: ${root}\n${String(result.stderr).trim()}`);
  return result.stdout
    .split("\0")
    .filter((rel) => TS_SOURCE.test(rel))
    .sort();
}

function layerSources(root, unit, tracked) {
  if (tracked) return trackedSources(root, unit);
  const found = [];
  const stack = [`${unit.path}/src`];
  while (stack.length > 0) {
    const current = stack.pop();
    const abs = join(root, current);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs)) {
      const rel = `${current}/${name}`;
      if (statSync(join(root, rel)).isDirectory()) stack.push(rel);
      else if (TS_SOURCE.test(name)) found.push(rel);
    }
  }
  return found.sort();
}

function layerErrors(root, units, rules, tracked) {
  const errors = [];
  const covered = new Set();
  for (const rule of rules) {
    if (rule.kind !== "layers") continue;
    const unit = units.find((item) => item.id === rule.unit);
    if (!unit) {
      errors.push(`rule ${rule.id}: unknown unit ${rule.unit}`);
      continue;
    }
    if (covered.has(unit.id)) {
      errors.push(`rule ${rule.id}: second layers rule for unit ${unit.id}`);
      continue;
    }
    covered.add(unit.id);
    const layers = Array.isArray(rule.layers) ? rule.layers : [];
    if (layers.length === 0) {
      errors.push(`rule ${rule.id}: no layers`);
      continue;
    }
    const owner = new Map();
    for (const layer of layers) {
      for (const path of Array.isArray(layer.paths) ? layer.paths : []) {
        const prefix = layerPrefix(path);
        if (owner.has(prefix) && owner.get(prefix) !== layer.name)
          errors.push(
            `rule ${rule.id}: prefix ${prefix} is in two layers: ${owner.get(prefix)}, ${layer.name}`,
          );
        else owner.set(prefix, layer.name);
      }
    }
    let sources;
    try {
      sources = layerSources(root, unit, tracked);
    } catch (error) {
      if (!(error instanceof GitListError)) throw error;
      errors.push(error.message);
      continue;
    }
    for (const file of sources) {
      if (isProductionPath(file) && layerIndex(rule, unit.path, file) < 0)
        errors.push(`rule ${rule.id}: ${file} is in no layer`);
    }
  }
  return errors;
}

function allowSuffix(rules, id) {
  const rule = rules.find((item) => item.kind === "edge" && item.from === id);
  const allow = rule && Array.isArray(rule.allow) ? rule.allow.slice() : [];
  allow.sort((a, b) => a.localeCompare(b));
  const listed = allow.map((item) => `\`${item}\``).join(", ");
  return listed.length === 0 ? "allows" : `allows ${listed}`;
}

function render(units, rules = []) {
  const lines = [
    "<!-- @generated -->",
    "<!-- Generated by scripts/arch-map.mjs from architecture/map.json. Do not edit. -->",
    "",
    "# Repository structure",
    "",
  ];
  for (const kind of ["package", "crate"]) {
    lines.push(kind === "package" ? "## Packages" : "## Crates", "");
    const rows = units
      .filter((unit) => unit.kind === kind)
      .sort((a, b) => a.path.localeCompare(b.path));
    for (const unit of rows)
      lines.push(`- \`${unit.id}\` \`${unit.path}\` ${unit.role} ${allowSuffix(rules, unit.id)}`);
    lines.push("");
  }
  return lines.join("\n");
}

/** Unit id of `file`, or null when no unit path holds it by whole segments. */
export function unitOfFile(map, file) {
  const units = map && Array.isArray(map.units) ? map.units : [];
  const norm = String(file).replaceAll("\\", "/");
  let best = null;
  for (const unit of units) {
    const path = unit.path;
    if (typeof path !== "string" || path.length === 0) continue;
    if (norm === path || norm.startsWith(`${path}/`)) {
      if (best === null || path.length > best.path.length) best = unit;
    }
  }
  return best === null ? null : best.id;
}

/** The `layers` rule of a unit, or null. */
export function layersRuleOf(rules, unitId) {
  return rules.find((rule) => rule.kind === "layers" && rule.unit === unitId) ?? null;
}

/**
 * Index in `rule.layers` of the layer holding a production `src` file of the unit, or -1.
 * The longest prefix wins; a folder matches by whole segment, a file exactly.
 */
export function layerIndex(rule, unitPath, file) {
  const norm = String(file).replaceAll("\\", "/");
  const src = `${unitPath}/src/`;
  if (!norm.startsWith(src) || !isProductionPath(norm)) return -1;
  const rel = norm.slice(src.length);
  let best = -1;
  let length = -1;
  (Array.isArray(rule.layers) ? rule.layers : []).forEach((layer, index) => {
    for (const path of Array.isArray(layer.paths) ? layer.paths : []) {
      const prefix = layerPrefix(path);
      if ((rel === prefix || rel.startsWith(`${prefix}/`)) && prefix.length > length) {
        best = index;
        length = prefix.length;
      }
    }
  });
  return best;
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
  const rules = Array.isArray(parsed.rules) ? parsed.rules : [];
  const tracked = process.argv.includes("--tracked");
  const errors = errorsFor(root, units, rules, tracked, parsed.roles);
  if (errors.length > 0) {
    process.stderr.write(`${errors.join("\n")}\n`);
    process.exit(1);
  }
  const page = render(units, rules);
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
