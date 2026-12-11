import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dependencyRun, findViolations } from "./arch-check.mjs";
import { splitSizeEntries } from "./arch-size.mjs";
import { removed as removedEntries, shrunk as shrunkGroups } from "./arch-guard.mjs";
import { baseTextOf, isProductionPath, moveProof } from "./move-proof.mjs";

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

// A test file is matched when `moveProof.tests` has an entry for it with moved
// lines and no failure. The others (modified, new, rename without hunk) stay.
export function matchedTestFiles(tests) {
  return (tests ?? [])
    .filter((entry) => entry.moved > 0 && entry.failures.length === 0)
    .map((entry) => entry.file);
}

export function unmatchedTestFiles(input) {
  const matched = matchedTestFiles(input.structural?.moveProof?.tests);
  return (input.changedTestFiles ?? []).filter((file) => !matched.includes(file));
}

function testFailures(proof) {
  return (proof.tests ?? []).flatMap((entry) => entry.failures);
}

function movedLines(proof) {
  return (proof.moved ?? 0) + (proof.tests ?? []).reduce((sum, entry) => sum + entry.moved, 0);
}

function headGreen(run) {
  return (run.violations ?? []).length === 0 && (run.stale ?? []).length === 0;
}

function isLiftedForm(text) {
  const line = text.trim();
  return DYNAMIC.test(line)
    || /^import\s+['"`][^'"`]*['"`]\s*;?$/.test(line)
    || /^import\s+(?:type\s+)?(?:\{[^}]*\}|[\w$]+)\s+from\s+['"`][^'"`]*['"`]\s*;?$/.test(line)
    || /^export\s+(?:type\s+)?(?:\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)\s+from\s+['"`][^'"`]*['"`]\s*;?$/.test(line);
}

function maskSpecifier(text) {
  const line = text.trim();
  for (const rule of [/import\(\s*(['"`])[^'"`]*\1/, /\bfrom\s+(['"`])[^'"`]*\1/, /^import\s+(['"`])[^'"`]*\1/]) {
    const match = line.match(rule);
    const quoted = match?.[0].match(/(['"`])[^'"`]*\1/);
    if (!match || match.index === undefined || !quoted || quoted.index === undefined) continue;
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

function hunkPairs(diffText) {
  const added = [];
  const removed = [];
  let oldFile = "";
  let newFile = "";
  let oldLine = 0;
  let newLine = 0;
  let hunk = 0;
  for (const raw of String(diffText ?? "").split("\n")) {
    if (raw.startsWith("diff --git ")) {
      const match = raw.match(/^diff --git a\/(\S+) b\/(\S+)$/);
      oldFile = match?.[1] ?? "";
      newFile = match?.[2] ?? "";
    } else if (raw.startsWith("@@")) {
      const match = raw.match(/@@ -(\d+)(?:,\d+)? \+(\d+)/);
      oldLine = match ? Number(match[1]) : 1;
      newLine = match ? Number(match[2]) : 1;
      hunk += 1;
    } else {
      const plus = raw.startsWith("+") && !raw.startsWith("+++");
      const minus = raw.startsWith("-") && !raw.startsWith("---");
      const body = raw.slice(1);
      if (plus && isProductionPath(newFile) && body.trim()) added.push({ file: newFile, line: newLine, text: body, hunk, used: false });
      if (minus && isProductionPath(oldFile) && body.trim()) removed.push({ file: oldFile, line: oldLine, text: body, hunk, used: false });
      if (plus) newLine += 1;
      else if (minus) oldLine += 1;
      else if (raw.startsWith(" ")) oldLine += 1, newLine += 1;
    }
  }
  for (const line of added) {
    const hit = removed.find((old) => !old.used && old.text.trim() === line.text.trim());
    if (hit) hit.used = line.used = true, line.match = hit;
  }
  const pairs = [];
  const take = (nextAdded, nextRemoved) => {
    for (let index = 0; index < Math.min(nextAdded.length, nextRemoved.length); index += 1) {
      nextAdded[index].used = nextRemoved[index].used = true;
      pairs.push({ added: nextAdded[index], removed: nextRemoved[index] });
    }
  };
  const live = (lines, id) => lines.filter((line) => !line.used && line.hunk === id);
  for (const id of new Set([...added, ...removed].filter((line) => !line.used).map((line) => line.hunk)))
    take(live(added, id), live(removed, id));
  const groups = new Map();
  for (const line of added)
    if (line.match) {
      const key = `${line.match.file}\0${line.file}`;
      groups.set(key, [...(groups.get(key) ?? []), line]);
    }
  for (const group of groups.values()) {
    group.sort((left, right) => left.match.line - right.match.line);
    for (let index = 0; index < group.length - 1; index += 1) {
      const left = group[index];
      const right = group[index + 1];
      const lo = Math.min(left.line, right.line);
      const hi = Math.max(left.line, right.line);
      take(
        added.filter((line) => !line.used && line.file === left.file && line.line > lo && line.line < hi),
        removed.filter((line) => !line.used && line.file === left.match.file && line.line > left.match.line && line.line < right.match.line),
      );
    }
  }
  return pairs;
}
function partnerOf(failure, pairs) {
  if (failure.side !== "added") return null;
  const hit = (item) => item.added.file === failure.file && item.added.line === failure.line && item.added.text === failure.text;
  return pairs.find(hit)?.removed ?? null;
}
function ownAdded(failure, failures, violations, pairs) {
  if (failure.side !== "added" || !isLiftedForm(failure.text)) return false;
  const partner = partnerOf(failure, pairs);
  if (partner) return violationAt(violations, partner.file, partner.line) && sameExceptPath(failure.text, partner.text);
  return failures.some((old) => old.side === "removed" && old.file === failure.file && violationAt(violations, old.file, old.line) && sameExceptPath(failure.text, old.text));
}

function ownFailure(failure, failures, violations, pairs) {
  if (norm(failure.file) === BASELINE) return true;
  if (failure.side === "removed" && violationAt(violations, failure.file, failure.line))
    return true;
  return ownAdded(failure, failures, violations, pairs);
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

export function judgeStructural(input, lines = []) {
  /** @type {string[]} */
  const errors = [];
  const part = input.structural;
  if (part == null || typeof part !== "object") return { lift: false, errors };
  const proof = part.moveProof;
  const headRun = part.headRun;
  if (proof == null || headRun == null) return { lift: false, errors };
  if (unmatchedTestFiles(input).length > 0) return { lift: false, errors };
  if (!sourceChange(input.changedFiles)) return { lift: false, errors };
  if (!baselineChanged(input.changedFiles)) {
    for (const entry of headRun.stale ?? [])
      errors.push(`stale baseline entry ${entry.rule} ${entry.file}`);
    if (proof.pass === true && testFailures(proof).length === 0 && movedLines(proof) > 0 && headGreen(headRun))
      return { lift: true, errors };
    return { lift: false, errors };
  }
  const { delta, baseRun } = part;
  if (delta == null || baseRun == null) return { lift: false, errors };
  const removed = delta.removed ?? [];
  if ((delta.shrunk ?? []).length === 0) return { lift: false, errors };
  const violations = baseRun.violations ?? [];
  const failures = proof.failures ?? [];
  const pairs = hunkPairs(part.diff);
  const others = failures.filter((failure) => !ownFailure(failure, failures, violations, pairs));
  for (const failure of failures) {
    const partner = partnerOf(failure, pairs);
    if (!partner || norm(partner.file) === BASELINE || violationAt(violations, partner.file, partner.line)) continue;
    if (!others.some((item) => item.file === partner.file && item.line === partner.line && item.text === partner.text))
      others.push(partner);
  }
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
      const found = rows.some((row) => { const text = row.join(" ").replace(/`/g, ""); return row.length > 0 && !row.every(isNaCell) && text.includes(entry.file) && text.includes(entry.rule); });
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

export function loadStructural(root, changedFiles, changedTestFiles = []) {
  if (!sourceChange(changedFiles)) return none();
  const baseName = process.env.HYGIENE_BASE ?? "origin/v1-alpha";
  let merge = "";
  let diff = "";
  try {
    merge = git(["merge-base", baseName, "HEAD"], root).trim();
    diff = git(["diff", "--no-renames", `${merge}...HEAD`], root);
  } catch {
    return none();
  }
  const proof = moveProof(diff, baseTextOf(diff, (file) => git(["show", `${merge}:${file}`], root)));
  const moved = (proof.tests ?? []).filter((entry) => entry.moved > 0);
  if (changedTestFiles.length > 0 && !moved.some((entry) => changedTestFiles.includes(entry.file)))
    return none();
  const failed = moved
    .flatMap((entry) => entry.failures)
    .map((failure) => `${failure.file}:${failure.line} ${failure.text}`)
    .join("\n");
  const map = asMap(readJson(join(root, "architecture/map.json")));
  const headEntries = asEntries(readJson(join(root, BASELINE)));
  if (map === null || headEntries === null) return none();
  let headFound;
  try {
    headFound = findViolations(map, root);
  } catch {
    return none();
  }
  const { rest } = splitSizeEntries(map, headEntries);
  const headRun = dependencyRun(rest, headFound);
  if (!baselineChanged(changedFiles))
    return { structural: { moveProof: proof, delta: { shrunk: [], removed: [] }, baseRun: emptyRun(), headRun }, report: failed };
  let baseEntries = null;
  try {
    baseEntries = asEntries(JSON.parse(git(["show", `${merge}:${BASELINE}`], root)));
  } catch {
    baseEntries = null;
  }
  if (baseEntries === null)
    return { structural: { moveProof: proof, delta: null, baseRun: emptyRun(), headRun }, report: failed };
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
  const baseRun = dependencyRun(rest, baseFound);
  const red = covers(baseRun.violations ?? [], delta.removed);
  const green = headGreen(headRun);
  const shrink = delta.shrunk.length > 0 ? `redOnBase ${red} greenOnHead ${green}` : "";
  const report = [shrink, failed].filter((part) => part !== "").join("\n");
  return { structural: { moveProof: proof, delta, baseRun, headRun, diff }, report };
}
