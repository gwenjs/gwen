#!/usr/bin/env node
// Seconds from CI run 47844052006. A package that run did not name weighs 8 (under 16).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** @type {Record<string, number>} */
const SECONDS = {
  "@gwenjs/plugin-conformance": 204,
  "@gwenjs/core": 84,
  "@gwenjs/vite": 60,
  "@gwenjs/physics3d": 38,
  "@gwenjs/docs-check": 30,
  "@gwenjs/app": 24,
  "@gwenjs/physics2d": 19,
};
const DEFAULT_SECONDS = 8;
const SPLIT = { "@gwenjs/plugin-conformance": 2 };

/** @param {string} pattern @returns {string[]} */
function workspacePackageDirs(pattern) {
  const star = pattern.indexOf("*");
  if (star === -1) return [join(root, pattern)];
  const slash = pattern.lastIndexOf("/", star);
  const parent = slash === -1 ? root : join(root, pattern.slice(0, slash));
  const prefix = pattern.slice(slash + 1, star);
  const suffix = pattern.slice(star + 1);
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .filter((name) => name.startsWith(prefix) && name.endsWith(suffix))
    .map((name) => join(parent, name));
}

/** @returns {Map<string, boolean>} */
function workspacePackages() {
  const yaml = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  const patterns = [...yaml.matchAll(/^ {2}- ['"]([^'"]+)['"]\s*$/gm)].map(
    (match) => match[1] ?? "",
  );
  const packages = new Map();
  for (const pattern of patterns) {
    for (const dir of workspacePackageDirs(pattern)) {
      const file = join(dir, "package.json");
      if (!existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, "utf8"));
      if (typeof pkg.name !== "string") continue;
      packages.set(pkg.name, typeof pkg.scripts?.test === "string");
    }
  }
  return packages;
}

/**
 * @param {string[]} argv
 * @returns {{ mode: string, selected: string, count: number }}
 */
function parseArgs(argv) {
  let mode = "";
  let selected = "";
  let count = 5;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--all") mode = "all";
    else if (arg === "--selected") {
      mode = "selected";
      selected = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--count") {
      count = Number(argv[i + 1]);
      i += 1;
    } else {
      console.error(`unknown argument ${arg}`);
      process.exit(1);
    }
  }
  if (mode !== "all" && mode !== "selected") {
    console.error("pass --all or --selected");
    process.exit(1);
  }
  if (!Number.isInteger(count) || count < 1) {
    console.error("count must be a positive integer");
    process.exit(1);
  }
  return { mode, selected, count };
}

/**
 * @param {string} name
 * @returns {number}
 */
function secondsOf(name) {
  return SECONDS[name] ?? DEFAULT_SECONDS;
}

/**
 * @param {string[]} projects
 * @returns {number}
 */
function binSeconds(projects) {
  return projects.reduce((sum, name) => sum + secondsOf(name), 0);
}

/**
 * @param {number} shard
 * @param {string[]} projects
 * @param {string} vitestShard
 * @returns {{ shard: number, projects: string[], filters: string, vitest_shard: string }}
 */
function entry(shard, projects, vitestShard) {
  return {
    shard,
    projects,
    filters: projects.map((name) => `--filter ${name}`).join(" "),
    vitest_shard: vitestShard,
  };
}

/**
 * @param {string[]} names
 * @param {number} count
 * @returns {{ include: { shard: number, projects: string[], filters: string, vitest_shard: string }[] }}
 */
function plan(names, count) {
  /** @type {{ projects: string[], vitest_shard: string }[]} */
  const splits = [];
  /** @type {string[]} */
  const rest = [];
  for (const name of names) {
    const parts = SPLIT[name];
    if (parts === undefined) {
      rest.push(name);
      continue;
    }
    for (let part = 1; part <= parts; part++) {
      splits.push({ projects: [name], vitest_shard: `${part}/${parts}` });
    }
  }
  const binCount = Math.max(0, count - splits.length);
  /** @type {string[][]} */
  const bins = [];
  for (let i = 0; i < binCount; i++) bins.push([]);
  const ordered = [...rest].sort((a, b) => secondsOf(b) - secondsOf(a) || a.localeCompare(b));
  for (const name of ordered) {
    let lightest = 0;
    for (let i = 1; i < bins.length; i++) {
      const bin = bins[i] ?? [];
      const best = bins[lightest] ?? [];
      if (binSeconds(bin) < binSeconds(best)) lightest = i;
    }
    bins[lightest]?.push(name);
  }
  /** @type {{ shard: number, projects: string[], filters: string, vitest_shard: string }[]} */
  const include = [];
  for (const split of splits) {
    include.push(entry(include.length + 1, split.projects, split.vitest_shard));
  }
  for (const bin of bins) {
    if (bin.length === 0) continue;
    include.push(entry(include.length + 1, bin, ""));
  }
  return { include };
}

const args = parseArgs(process.argv.slice(2));
const packages = workspacePackages();
const names =
  args.mode === "all"
    ? [...packages.keys()].filter(
        (name) => packages.get(name) === true && name.startsWith("@gwenjs/"),
      )
    : args.selected
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== "" && packages.get(name) === true);
process.stdout.write(`${JSON.stringify(plan(names, args.count))}\n`);
