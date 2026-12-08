import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { blastRadius, spread, undeclared } from "./arch-spread.mjs";
import { generatedPaths, gitEnv } from "./generated-files.mjs";

const DAY = 86400000;
const HEAD = [
  "week",
  "pulls",
  "files median",
  "files p90",
  "productionFiles median",
  "productionFiles p90",
  "productionUnits median",
  "productionUnits p90",
  "multiUnit",
  "rustAndTypeScript",
  "declared",
  "warned",
  "share",
];

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function option(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) return undefined;
  return value;
}

function dayMs(value, name) {
  if (value === undefined) fail(`missing ${name}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(`bad date ${value}`);
  const [year, month, day] = value.split("-").map((part) => Number(part));
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    fail(`bad date ${value}`);
  }
  return ms;
}

function run(cmd, args) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    env: gitEnv(),
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function gitText(args) {
  try {
    return run("git", args);
  } catch {
    return null;
  }
}

function monday(ms) {
  const date = new Date(ms);
  const delta = date.getUTCDay() === 0 ? 6 : date.getUTCDay() - 1;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - delta);
}

function label(ms) {
  const date = new Date(ms);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const mid = sorted.length / 2;
  if (sorted.length % 2 === 1) return sorted[mid - 0.5];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function p90(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(0.9 * sorted.length) - 1];
}

function commits(ref) {
  const out = gitText(["log", "--first-parent", "--format=%H %cI", ref]);
  if (out === null) fail(`unknown ref ${ref}`);
  return out
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const space = line.indexOf(" ");
      return { sha: line.slice(0, space), at: Date.parse(line.slice(space + 1)) };
    });
}

function snapshot(history, end) {
  let hit = null;
  for (const commit of history) {
    if (commit.at <= end && (hit === null || commit.at > hit.at)) hit = commit;
  }
  if (hit === null) return { map: { units: [] }, sums: null };
  const mapText = gitText(["show", `${hit.sha}:architecture/map.json`]);
  const baseText = gitText(["show", `${hit.sha}:architecture/baseline.json`]);
  let map = { units: [] };
  if (mapText !== null) {
    try {
      map = JSON.parse(mapText);
    } catch {
      fail("map is non-JSON");
    }
  }
  if (baseText === null) return { map, sums: null };
  let parsed;
  try {
    parsed = JSON.parse(baseText);
  } catch {
    fail("baseline is non-JSON");
  }
  if (typeof parsed !== "object" || parsed === null || !Array.isArray(parsed.entries)) {
    fail("baseline missing entries");
  }
  const sums = new Map();
  for (const entry of parsed.entries) {
    if (typeof entry.rule !== "string" || typeof entry.count !== "number")
      fail("baseline entry missing a field");
    sums.set(entry.rule, (sums.get(entry.rule) ?? 0) + entry.count);
  }
  return { map, sums };
}

function pullName(raw) {
  return typeof raw === "object" && raw !== null && Number.isInteger(raw.number)
    ? `#${raw.number}`
    : "";
}

function checkPull(raw) {
  const name = pullName(raw);
  if (typeof raw !== "object" || raw === null || !Number.isInteger(raw.number))
    fail("pull missing number");
  if (typeof raw.mergedAt !== "string" || Number.isNaN(Date.parse(raw.mergedAt)))
    fail(`pull ${name} missing mergedAt`);
  if (typeof raw.base !== "string") fail(`pull ${name} missing base`);
  if (
    !Array.isArray(raw.changedFiles) ||
    raw.changedFiles.some((file) => typeof file !== "string")
  ) {
    fail(`pull ${name} missing changedFiles`);
  }
  if (!Number.isInteger(raw.changedFilesCount)) fail(`pull ${name} missing changedFilesCount`);
  if (typeof raw.body !== "string") fail(`pull ${name} missing body`);
  if (raw.changedFiles.length < raw.changedFilesCount) fail(`truncated file list #${raw.number}`);
  return raw;
}

function loadFile(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    fail(`missing pulls file ${file}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail("pulls file is non-JSON");
  }
  if (!Array.isArray(parsed)) fail("pulls file is non-JSON");
  return parsed.map((raw) => checkPull(raw));
}

function refBase(ref) {
  return ref.startsWith("origin/") ? ref.slice("origin/".length) : ref;
}

function ghText(args) {
  const env = gitEnv();
  delete env.FORCE_COLOR;
  delete env.CLICOLOR_FORCE;
  delete env.GH_FORCE_TTY;
  env.NO_COLOR = "1";
  try {
    return execFileSync("gh", args, {
      encoding: "utf8",
      env,
      maxBuffer: 1 << 26,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr =
      typeof error === "object" && error !== null && "stderr" in error ? error.stderr : "";
    const line =
      (typeof stderr === "string" ? stderr : "").split("\n").find((item) => item !== "") ?? "";
    fail(`gh failed: ${line}`);
  }
}

function originRepo() {
  const url = gitText(["remote", "get-url", "origin"]);
  const matched =
    url === null ? null : /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?\s*$/.exec(url.trim());
  if (matched === null || matched[1] === undefined || matched[2] === undefined)
    fail("unknown repo");
  return `${matched[1]}/${matched[2]}`;
}

function ghNames(repo, number) {
  const text = ghText([
    "api",
    "--paginate",
    `repos/${repo}/pulls/${number}/files`,
    "--jq",
    ".[].filename",
  ]);
  return text.split("\n").filter((line) => line !== "");
}

function ghField(raw, key) {
  if (typeof raw !== "object" || raw === null || !(key in raw)) return undefined;
  return raw[key];
}

function ghOne(repo, raw) {
  const number = ghField(raw, "number");
  const mergedAt = ghField(raw, "mergedAt");
  const base = ghField(raw, "baseRefName");
  const body = ghField(raw, "body");
  const count = ghField(raw, "changedFiles");
  if (!Number.isInteger(number)) fail("pull missing number");
  if (typeof mergedAt !== "string" || Number.isNaN(Date.parse(mergedAt)))
    fail(`pull #${number} missing mergedAt`);
  if (typeof base !== "string") fail(`pull #${number} missing base`);
  if (typeof body !== "string") fail(`pull #${number} missing body`);
  if (!Number.isInteger(count)) fail(`pull #${number} missing changedFilesCount`);
  return checkPull({
    number,
    mergedAt,
    base,
    body,
    changedFiles: ghNames(repo, number),
    changedFilesCount: count,
  });
}

function loadGh(from, to, ref) {
  const repo = originRepo();
  const text = ghText([
    "pr",
    "list",
    "--state",
    "merged",
    "--base",
    refBase(ref),
    "--search",
    `merged:${label(from - DAY)}..${label(to + DAY)}`,
    "--limit",
    "1000",
    "--json",
    "number,mergedAt,baseRefName,body,changedFiles",
  ]);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail("gh output is non-JSON");
  }
  if (!Array.isArray(parsed)) fail("gh output is non-JSON");
  if (parsed.length >= 1000) fail("pull list truncated");
  return parsed.map((raw) => ghOne(repo, raw));
}

function row(name, pulls, snap, rules) {
  const cells = [name, String(pulls.length)];
  if (pulls.length === 0) {
    cells.push("n/a", "n/a", "n/a", "n/a", "n/a", "n/a", "0", "0", "0", "0", "n/a");
  } else {
    const reports = pulls.map((pull) => {
      const report = spread(
        snap.map,
        pull.changedFiles,
        generatedPaths(process.cwd(), pull.changedFiles),
      );
      const declared = blastRadius(pull.body);
      return {
        files: pull.changedFilesCount,
        productionFiles: report.productionFiles,
        units: report.productionUnits.length,
        multi: report.productionUnits.length > 1,
        rust: report.rustAndTypeScript,
        declared: declared !== null,
        warned: declared !== null && undeclared(report, declared.units).length > 0,
      };
    });
    const tally = (key) => String(reports.filter((item) => item[key]).length);
    const declared = reports.filter((item) => item.declared).length;
    const warned = reports.filter((item) => item.warned).length;
    cells.push(
      String(median(reports.map((item) => item.files))),
      String(p90(reports.map((item) => item.files))),
      String(median(reports.map((item) => item.productionFiles))),
      String(p90(reports.map((item) => item.productionFiles))),
      String(median(reports.map((item) => item.units))),
      String(p90(reports.map((item) => item.units))),
      tally("multi"),
      tally("rust"),
      String(declared),
      String(warned),
      declared === 0 ? "n/a" : (warned / declared).toFixed(2),
    );
  }
  for (const rule of rules)
    cells.push(snap.sums === null ? "n/a" : String(snap.sums.get(rule) ?? 0));
  return `| ${cells.join(" | ")} |`;
}

function main() {
  const argv = process.argv.slice(2);
  const known = new Set(["--from", "--to", "--ref", "--pulls"]);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (!arg.startsWith("--")) continue;
    if (!known.has(arg)) fail(`unknown argument ${arg}`);
    index += 1;
  }
  const from = dayMs(option(argv, "--from"), "--from");
  const to = dayMs(option(argv, "--to"), "--to");
  if (from > to) fail("from after to");
  const ref = option(argv, "--ref") ?? "origin/v1-alpha";
  if (gitText(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]) === null)
    fail(`unknown ref ${ref}`);
  const file = option(argv, "--pulls");
  const loaded = file === undefined ? loadGh(from, to, ref) : loadFile(file);
  const pulls = loaded.filter((item) => item.base === refBase(ref));
  const history = commits(ref);
  const periodEnd = to + DAY;
  const start = monday(from);
  const finish = monday(to);
  const weeks = [];
  for (let cursor = start; cursor <= finish; cursor += 7 * DAY) weeks.push(cursor);
  const cache = new Map();
  const at = (end) => {
    if (!cache.has(end)) cache.set(end, snapshot(history, end));
    return cache.get(end);
  };
  const weekEnds = weeks.map((week) => Math.min(week + 7 * DAY - 1000, periodEnd - 1000));
  const periodSnap = at(periodEnd - 1000);
  const rules = [
    ...new Set([
      ...weekEnds.flatMap((end) => [...(at(end).sums?.keys() ?? [])]),
      ...(periodSnap.sums?.keys() ?? []),
    ]),
  ].sort();
  const inPeriod = pulls.filter((pull) => {
    const atMs = Date.parse(pull.mergedAt);
    return atMs >= from && atMs < periodEnd;
  });
  const header = [...HEAD, ...rules];
  const lines = [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`];
  for (let index = 0; index < weeks.length; index += 1) {
    const week = weeks[index] ?? start;
    const low = Math.max(week, from);
    const high = Math.min(week + 7 * DAY, periodEnd);
    const group = inPeriod.filter((pull) => {
      const atMs = Date.parse(pull.mergedAt);
      return atMs >= low && atMs < high;
    });
    lines.push(row(label(week), group, at(weekEnds[index] ?? periodEnd - 1000), rules));
  }
  lines.push(row("period", inPeriod, periodSnap, rules));
  process.stdout.write(`${lines.join("\n")}\n`);
}

main();
