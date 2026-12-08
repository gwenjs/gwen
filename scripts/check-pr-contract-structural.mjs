/**
 * Structural exception for a baseline shrink and a pure move.
 * Missing input, or a baseline absent at the base: no exception and no throw.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dependencyRun, findViolations } from "./arch-check.mjs";
import { removed as removedEntries, shrunk as shrunkGroups } from "./arch-guard.mjs";
import { moveProof } from "./move-proof.mjs";

const BASELINE = "architecture/baseline.json";
const COMMAND = "node scripts/arch-check.mjs";
const DYNAMIC =
  /^(?:(?:const|let|var)\s+[\w$]+\s*=\s*)?(?:await\s+)?import\(\s*(['"`])[^'"`]*\1\s*\)\s*;?$/;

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

function isLiftedForm(text) {
  const line = text.trim();
  if (DYNAMIC.test(line)) return true;
  if (/^import\s+['"`][^'"`]*['"`]\s*;?$/.test(line)) return true;
  if (/^import\s+(?:type\s+)?(?:\{[^}]*\}|[\w$]+)\s+from\s+['"`][^'"`]*['"`]\s*;?$/.test(line))
    return true;
  return /^export\s+(?:type\s+)?(?:\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)\s+from\s+['"`][^'"`]*['"`]\s*;?$/.test(
    line,
  );
}

function maskSpecifier(text) {
  const line = text.trim();
  const rules = [
    /import\(\s*(['"`])[^'"`]*\1/,
    /\bfrom\s+(['"`])[^'"`]*\1/,
    /^import\s+(['"`])[^'"`]*\1/,
  ];
  for (const rule of rules) {
    const match = line.match(rule);
    if (!match || match.index === undefined) continue;
    const quoted = match[0].match(/(['"`])[^'"`]*\1/);
    if (!quoted || quoted.index === undefined) continue;
    const at = match.index + quoted.index;
    return `${line.slice(0, at)}PATH${line.slice(at + quoted[0].length)}`;
  }
  return null;
}

function sameExceptPath(added, removed) {
  const left = maskSpecifier(added);
  const right = maskSpecifier(removed);
  return left !== null && left === right;
}

function violationAt(violations, file, line) {
  return violations.some((item) => item.file === file && item.line === line);
}

function ownAdded(failure, failures, violations) {
  if (failure.side !== "added" || !isLiftedForm(failure.text)) return false;
  const removed = failures.filter(
    (old) =>
      old.side === "removed" &&
      old.file === failure.file &&
      violationAt(violations, old.file, old.line),
  );
  if (removed.some((old) => sameExceptPath(failure.text, old.text))) return true;
  if (failure.reason !== "changed") return false;
  if (!violationAt(violations, failure.file, failure.line)) return false;
  return !removed.some((old) => old.line === failure.line);
}

function ownFailure(failure, failures, violations) {
  if (norm(failure.file) === BASELINE) return true;
  if (failure.side === "removed" && violationAt(violations, failure.file, failure.line))
    return true;
  return ownAdded(failure, failures, violations);
}

function covers(violations, removed) {
  return removed.every((entry) =>
    violations.some(
      (item) => item.rule === entry.rule && item.file === entry.file && item.to === entry.to,
    ),
  );
}

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isRow(line) {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|");
}

function isSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function isNaCell(cell) {
  return /^n\/a$/i.test(cell.replace(/`/g, "").trim());
}

function tableRows(lines, headingWord) {
  const heading = lines.findIndex((line) =>
    new RegExp(`^#{1,6}\\s+${headingWord}\\b`, "i").test(line),
  );
  if (heading === -1) return null;
  for (let i = heading + 1; i < lines.length; i++) {
    if (/^#{1,6}\s+/.test(lines[i] ?? "")) break;
    if (!isRow(lines[i] ?? "") || !isSeparator(lines[i + 1] ?? "")) continue;
    /** @type {string[][]} */
    const rows = [];
    for (let j = i + 2; j < lines.length && isRow(lines[j] ?? ""); j++)
      rows.push(splitRow(lines[j] ?? ""));
    return rows;
  }
  return [];
}

function citesCommand(cell) {
  const text = cell.replace(/`/g, "");
  let from = 0;
  while (from <= text.length - COMMAND.length) {
    const at = text.indexOf(COMMAND, from);
    if (at === -1) return false;
    const before = at === 0 ? "" : text[at - 1];
    const after = text[at + COMMAND.length] ?? "";
    if (!/[\w./-]/.test(before) && !/[\w./-]/.test(after)) return true;
    from = at + 1;
  }
  return false;
}

function acceptanceCites(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i] ?? "") || !isSeparator(lines[i + 1] ?? "")) continue;
    const header = splitRow(lines[i] ?? "")
      .join(" ")
      .toLowerCase();
    if (!header.includes("acceptance") || !header.includes("test")) continue;
    for (let j = i + 2; j < lines.length && isRow(lines[j] ?? ""); j++) {
      if (splitRow(lines[j] ?? "").some(citesCommand)) return true;
    }
  }
  return false;
}

/**
 * @param {{ structural?: { moveProof?: { pass: boolean, moved: number, failures?: { file: string, side: string, line: number, text: string, reason: string }[] }, delta?: { shrunk: unknown[], removed: { rule: string, file: string, to: string }[] } | null, baseRun?: { violations: { rule: string, file: string, line: number, to: string }[] }, headRun?: { violations?: unknown[], stale?: { rule: string, file: string }[] } } | null, changedFiles?: string[], changedTestFiles?: string[] }} input
 * @param {string[]} [lines]
 * @returns {{ lift: boolean, errors: string[] }}
 */
export function judgeStructural(input, lines = []) {
  /** @type {string[]} */
  const errors = [];
  const part = input.structural;
  if (part == null || typeof part !== "object") return { lift: false, errors };
  const proof = part.moveProof;
  const headRun = part.headRun;
  if (proof == null || headRun == null) return { lift: false, errors };
  if ((input.changedTestFiles ?? []).length > 0) return { lift: false, errors };
  if (!sourceChange(input.changedFiles)) return { lift: false, errors };
  if (!baselineChanged(input.changedFiles)) {
    for (const entry of headRun.stale ?? [])
      errors.push(`stale baseline entry ${entry.rule} ${entry.file}`);
    if (proof.pass === true && proof.moved > 0 && headGreen(headRun)) return { lift: true, errors };
    return { lift: false, errors };
  }
  const { delta, baseRun } = part;
  if (delta == null || baseRun == null) return { lift: false, errors };
  const removed = delta.removed ?? [];
  if ((delta.shrunk ?? []).length === 0) return { lift: false, errors };
  const violations = baseRun.violations ?? [];
  const failures = proof.failures ?? [];
  const others = failures.filter((failure) => !ownFailure(failure, failures, violations));
  if (!covers(violations, removed) || !headGreen(headRun) || others.length > 0) {
    for (const failure of others) errors.push(`${failure.file}:${failure.line} ${failure.text}`);
    return { lift: false, errors };
  }
  const rows = tableRows(lines, "Red proof");
  const seen = new Set();
  if (rows) {
    for (const entry of removed) {
      const key = `${entry.file}\0${entry.rule}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const found = rows.some(
        (row) =>
          row.length > 0 &&
          !row.every(isNaCell) &&
          row.join(" ").replace(/`/g, "").includes(entry.file) &&
          row.join(" ").replace(/`/g, "").includes(entry.rule),
      );
      if (!found) errors.push(`Red proof table is missing a row for ${entry.file} (${entry.rule})`);
    }
  }
  if (!acceptanceCites(lines)) errors.push(`the Acceptance table must cite the command ${COMMAND}`);
  if (errors.length > 0) return { lift: false, errors };
  return { lift: true, errors };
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

function emptyRun() {
  return { violations: [], stale: [] };
}

function none() {
  return { structural: undefined, report: "" };
}

/**
 * Head run on every non-docs change with no test file.
 * Base run only when architecture/baseline.json changes.
 * Absent or invalid map or baseline: no exception and no throw.
 * @param {string} root
 * @param {string[]} changedFiles
 * @param {string[]} changedTestFiles
 */
export function loadStructural(root, changedFiles, changedTestFiles) {
  if (!sourceChange(changedFiles) || (changedTestFiles ?? []).length > 0) return none();
  const map = asMap(readJson(join(root, "architecture/map.json")));
  const headEntries = asEntries(readJson(join(root, BASELINE)));
  if (map === null || headEntries === null) return none();
  let headFound;
  try {
    headFound = findViolations(map, root);
  } catch {
    return none();
  }
  const headRun = dependencyRun(headEntries, headFound);
  const baseName = process.env.HYGIENE_BASE ?? "origin/v1-alpha";
  let merge = "";
  let diff = "";
  try {
    merge = git(["merge-base", baseName, "HEAD"], root).trim();
    diff = git(["diff", `${merge}...HEAD`], root);
  } catch {
    return none();
  }
  const proof = moveProof(diff);
  if (!baselineChanged(changedFiles)) {
    return {
      structural: {
        moveProof: proof,
        delta: { shrunk: [], removed: [] },
        baseRun: emptyRun(),
        headRun,
      },
      report: "",
    };
  }
  let baseEntries = null;
  try {
    baseEntries = asEntries(JSON.parse(git(["show", `${merge}:${BASELINE}`], root)));
  } catch {
    baseEntries = null;
  }
  if (baseEntries === null) {
    return {
      structural: { moveProof: proof, delta: null, baseRun: emptyRun(), headRun },
      report: "",
    };
  }
  const delta = {
    shrunk: shrunkGroups(baseEntries, headEntries),
    removed: removedEntries(baseEntries, headEntries),
  };
  const dir = mkdtempSync(join(tmpdir(), "pr-contract-base-"));
  let baseFound = null;
  try {
    git(["worktree", "add", "--detach", dir, merge], root);
    baseFound = findViolations(map, dir);
  } catch {
    baseFound = null;
  } finally {
    try {
      git(["worktree", "remove", "--force", dir], root);
    } catch {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (baseFound === null) return none();
  const baseRun = dependencyRun(headEntries, baseFound);
  const red = covers(baseRun.violations ?? [], delta.removed);
  const green = headGreen(headRun);
  const report = delta.shrunk.length > 0 ? `redOnBase ${red} greenOnHead ${green}` : "";
  return { structural: { moveProof: proof, delta, baseRun, headRun }, report };
}
