/**
 * Pure-move exception for the PR contract.
 * A missing structural input is no exception and does not throw.
 * Head run only: the baseline shrink and its base tree are a later part.
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dependencyRun, findViolations } from "./arch-check.mjs";
import { moveProof } from "./move-proof.mjs";

const BASELINE = "architecture/baseline.json";

function norm(file) {
  return String(file).split("\\").join("/");
}

function isDocs(file) {
  const path = norm(file);
  if (path.startsWith(".github/workflows/") || path.startsWith(".github/actions/")) return false;
  if (/\.(?:[cm]?[jt]s|tsx|jsx|vue|sh)$/.test(path) || /(?:^|\/)package\.json$/.test(path))
    return false;
  return path.startsWith("docs/") || path.endsWith(".md") || path.startsWith(".github/");
}

function baselineChanged(files) {
  return (files ?? []).some((file) => norm(file) === BASELINE);
}

function sourceChange(files) {
  return (files ?? []).some((file) => !isDocs(file));
}

function headGreen(run) {
  return (run.violations ?? []).length === 0 && (run.stale ?? []).length === 0;
}

/**
 * @param {{ structural?: { moveProof?: { pass: boolean, moved: number }, headRun?: { violations?: unknown[], stale?: { rule: string, file: string }[] } } | null, changedFiles?: string[], changedTestFiles?: string[] }} input
 * @returns {{ lift: boolean, errors: string[] }}
 */
export function judgeStructural(input) {
  /** @type {string[]} */
  const errors = [];
  const part = input.structural;
  if (part == null || typeof part !== "object") return { lift: false, errors };
  const proof = part.moveProof;
  const headRun = part.headRun;
  if (proof == null || headRun == null) return { lift: false, errors };
  if ((input.changedTestFiles ?? []).length > 0) return { lift: false, errors };
  if (!sourceChange(input.changedFiles) || baselineChanged(input.changedFiles))
    return { lift: false, errors };
  for (const entry of headRun.stale ?? [])
    errors.push(`stale baseline entry ${entry.rule} ${entry.file}`);
  if (proof.pass === true && proof.moved > 0 && headGreen(headRun)) return { lift: true, errors };
  return { lift: false, errors };
}

function git(args, cwd) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", args, { encoding: "utf8", cwd, env, maxBuffer: 1 << 26 });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
  return result.stdout;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function asMap(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    !Array.isArray(value.units) ||
    !Array.isArray(value.rules)
  )
    return null;
  return value;
}

function asEntries(value) {
  if (value === null || typeof value !== "object" || !Array.isArray(value.entries)) return null;
  return value.entries;
}

/**
 * Head run when a non-docs change has no test file.
 * Absent or invalid map or baseline: no exception and no throw.
 * @param {string} root
 * @param {string[]} changedFiles
 * @param {string[]} changedTestFiles
 */
export function loadStructural(root, changedFiles, changedTestFiles) {
  if (!sourceChange(changedFiles) || (changedTestFiles ?? []).length > 0) return undefined;
  const map = asMap(readJson(join(root, "architecture/map.json")));
  const headEntries = asEntries(readJson(join(root, BASELINE)));
  if (map === null || headEntries === null) return undefined;
  let headFound;
  try {
    headFound = findViolations(map, root);
  } catch {
    return undefined;
  }
  const headRun = dependencyRun(headEntries, headFound);
  const baseName = process.env.HYGIENE_BASE ?? "origin/v1-alpha";
  let diff = "";
  try {
    const merge = git(["merge-base", baseName, "HEAD"], root).trim();
    diff = git(["diff", `${merge}...HEAD`], root);
  } catch {
    return undefined;
  }
  return { moveProof: moveProof(diff), headRun };
}
