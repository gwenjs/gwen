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
  return execFileSync(cmd, args, { encoding: "utf8", env: gitEnv(), maxBuffer: 1 << 26 });
}

function gitText(args) {
  try {
    return run("git", args);
  } catch {
    return null;
  }
}

function refBase(ref) {
  return ref.startsWith("origin/") ? ref.slice("origin/".length) : ref;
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

function num(value) {
  return String(value);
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

function gh(args) {
  let out;
  try {
    out = run("gh", args);
  } catch (error) {
    const stderr =
      typeof error === "object" && error !== null && "stderr" in error ? error.stderr : "";
    const text = typeof stderr === "string" ? stderr.trim() : "";
    fail(`GitHub unreachable${text === "" ? "" : `: ${text}`}`);
  }
  try {
    return JSON.parse(out);
  } catch {
    fail("GitHub unreachable: non-JSON");
  }
}

function fromGh(base) {
  const listed = gh([
    "api",
    "--paginate",
    `repos/gwenjs/gwen/pulls?state=closed&base=${base}&per_page=100`,
  ]);
  if (!Array.isArray(listed)) fail("GitHub unreachable: non-JSON");
  const pulls = [];
  for (const item of listed) {
    if (typeof item !== "object" || item === null) fail("pull missing number");
    if (item.merged_at === null) continue;
    const files = gh(["api", "--paginate", `repos/gwenjs/gwen/pulls/${item.number}/files`]);
    if (!Array.isArray(files)) fail(`pull #${item.number} missing files`);
    const changedFiles = [];
    for (const file of files) {
      if (typeof file !== "object" || file === null || typeof file.filename !== "string") {
        fail(`pull #${item.number} missing filename`);
      }
      changedFiles.push(file.filename);
    }
    const baseRef = typeof item.base === "object" && item.base !== null ? item.base.ref : undefined;
    pulls.push(
      checkPull({
        number: item.number,
        mergedAt: item.merged_at,
        base: baseRef,
        changedFiles,
        changedFilesCount: item.changed_files,
        body: item.body,
      }),
    );
  }
  return pulls;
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
      num(median(reports.map((item) => item.files))),
      num(p90(reports.map((item) => item.files))),
      num(median(reports.map((item) => item.productionFiles))),
      num(p90(reports.map((item) => item.productionFiles))),
      num(median(reports.map((item) => item.units))),
      num(p90(reports.map((item) => item.units))),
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
  const ref = option(argv, "--ref") ?? "HEAD";
  if (gitText(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]) === null)
    fail(`unknown ref ${ref}`);
  const file = option(argv, "--pulls");
  const pulls = file === undefined ? fromGh(refBase(ref)) : loadFile(file);
  const base = refBase(ref);
  const counted = pulls.filter((pull) => pull.base === base);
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
  const weekEnds = weeks.map((week) => Math.min(week + 7 * DAY - 1000, periodEnd));
  const periodSnap = at(periodEnd);
  const rules = [
    ...new Set([
      ...weekEnds.flatMap((end) => [...(at(end).sums?.keys() ?? [])]),
      ...(periodSnap.sums?.keys() ?? []),
    ]),
  ].sort();
  const inPeriod = counted.filter((pull) => {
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
    lines.push(row(label(week), group, at(weekEnds[index] ?? periodEnd), rules));
  }
  lines.push(row("period", inPeriod, periodSnap, rules));
  process.stdout.write(`${lines.join("\n")}\n`);
}

main();
