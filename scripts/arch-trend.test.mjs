import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/arch-trend.mjs");
const trash = [];

const MAP = {
  units: [
    { id: "@gwenjs/kit", kind: "package", path: "packages/kit", role: "tooling" },
    { id: "gwen-core", kind: "crate", path: "crates/gwen-core", role: "core" },
  ],
};
const KIT = "## Blast radius\n\n- `@gwenjs/kit` touched\n";
const STATS =
  "week|pulls|files median|files p90|productionFiles median|productionFiles p90|productionUnits median|productionUnits p90|multiUnit|rustAndTypeScript|declared|warned|share".split(
    "|",
  );

function cleanEnv(base = process.env) {
  const env = { ...base };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args, dates = {}) {
  const env = cleanEnv();
  env.GIT_AUTHOR_NAME = "Trend Test";
  env.GIT_AUTHOR_EMAIL = "trend@example.com";
  env.GIT_COMMITTER_NAME = "Trend Test";
  env.GIT_COMMITTER_EMAIL = "trend@example.com";
  if (dates.author) env.GIT_AUTHOR_DATE = dates.author;
  if (dates.committer) env.GIT_COMMITTER_DATE = dates.committer;
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || result.stdout || "git failed");
}

function write(dir, rel, text) {
  mkdirSync(join(dir, dirname(rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

function at(iso) {
  return { author: iso, committer: iso };
}

function commitAt(dir, message, dates) {
  git(dir, ["add", "-A"]);
  git(dir, ["-c", "commit.gpgsign=false", "commit", "-m", message], dates);
}

function baseline(entries) {
  return `${JSON.stringify({ entries })}\n`;
}

function seed(dir, entries, iso = "2026-10-05T12:00:00Z") {
  write(dir, "architecture/map.json", `${JSON.stringify(MAP)}\n`);
  write(dir, "architecture/baseline.json", baseline(entries));
  commitAt(dir, "base", at(iso));
}

function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), "arch-trend-"));
  const mark = trash.length;
  try {
    git(dir, ["init", "-b", "main"]);
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    for (const file of trash.splice(mark)) rmSync(file, { force: true });
  }
}

function pullsFile(data) {
  const file = join(
    tmpdir(),
    `arch-trend-pulls-${trash.length}-${Math.random().toString(16).slice(2)}.json`,
  );
  writeFileSync(file, `${JSON.stringify(data)}\n`);
  trash.push(file);
  return file;
}

function pull(number, mergedAt, changedFiles, body = "", base = "main") {
  return {
    number,
    mergedAt,
    base,
    changedFiles,
    changedFilesCount: changedFiles.length,
    body,
  };
}

function table(header, rows) {
  const lines = [header, header.map(() => "---"), ...rows];
  return `${lines.map((cells) => `| ${cells.join(" | ")} |`).join("\n")}\n`;
}

function cells(
  week,
  n,
  med,
  p90,
  prodMed,
  prodP90,
  unitMed,
  unitP90,
  multi,
  rust,
  declared,
  warned,
  share,
  rules = [],
) {
  return [
    week,
    String(n),
    med,
    p90,
    prodMed,
    prodP90,
    unitMed,
    unitP90,
    String(multi),
    String(rust),
    String(declared),
    String(warned),
    share,
    ...rules,
  ];
}

function paths(count, name) {
  return Array.from({ length: count }, (_, index) => `packages/kit/src/${name}${index}.ts`);
}

function empty(week, rules) {
  return cells(week, 0, "n/a", "n/a", "n/a", "n/a", "n/a", "n/a", 0, 0, 0, 0, "n/a", rules);
}

function args(from, to, file, ref = "main") {
  return ["--from", from, "--to", to, "--ref", ref, "--pulls", file];
}

function run(dir, argv, env = process.env) {
  return spawnSync(process.execPath, [script, ...argv], { cwd: dir, encoding: "utf8", env });
}

function expectTable(dir, argv, header, rows, env) {
  const result = run(dir, argv, env);
  assert.equal(result.stdout, table(header, rows));
  assert.equal(result.status, 0, result.stderr);
}

test("arch-trend prints literal figures over an even week", () => {
  withRepo((dir) => {
    seed(dir, [
      { rule: "edge:@gwenjs/kit", count: 2 },
      { rule: "edge:@gwenjs/kit", count: 3 },
      { rule: "names", count: 1 },
    ]);
    const file = pullsFile([
      pull(1, "2026-10-06T00:00:00Z", ["packages/kit/src/a.ts"], KIT),
      pull(
        2,
        "2026-10-07T00:00:00Z",
        ["packages/kit/src/b.ts", "crates/gwen-core/src/lib.rs"],
        KIT,
      ),
      pull(3, "2026-10-08T00:00:00Z", ["packages/kit/src/c.ts", "README.md"]),
      pull(4, "2026-10-09T00:00:00Z", ["packages/kit/tests/c.test.ts"]),
      pull(5, "2026-10-13T00:00:00Z", paths(10, "w")),
      pull(6, "2026-10-14T00:00:00Z", paths(20, "x")),
    ]);
    const header = [...STATS, "edge:@gwenjs/kit", "names"];
    expectTable(dir, args("2026-10-05", "2026-10-18", file), header, [
      cells("2026-10-05", 4, "1.5", "2", "1", "2", "1", "2", 1, 1, 2, 1, "0.50", ["5", "1"]),
      cells("2026-10-12", 2, "15", "20", "15", "20", "1", "1", 0, 0, 0, 0, "n/a", ["5", "1"]),
      cells("period", 6, "2", "20", "1.5", "20", "1", "2", 1, 1, 2, 1, "0.50", ["5", "1"]),
    ]);
  });
});

test("arch-trend prints n/a before the baseline", () => {
  withRepo((dir) => {
    write(dir, "architecture/map.json", `${JSON.stringify(MAP)}\n`);
    commitAt(dir, "map", at("2026-10-04T23:59:59Z"));
    git(dir, ["checkout", "-b", "side"]);
    write(
      dir,
      "architecture/baseline.json",
      baseline([
        { rule: "alpha", count: 1000 },
        { rule: "beta", count: 1000 },
      ]),
    );
    commitAt(dir, "side", at("2026-10-11T23:59:59Z"));
    git(dir, ["checkout", "main"]);
    write(
      dir,
      "architecture/baseline.json",
      baseline([
        { rule: "alpha", count: 1 },
        { rule: "beta", count: 4 },
      ]),
    );
    commitAt(dir, "open", at("2026-10-05T00:00:00Z"));
    write(dir, "architecture/baseline.json", baseline([{ rule: "alpha", count: 2 }, { rule: "beta", count: 0 }]));
    commitAt(dir, "sunday", at("2026-10-11T20:00:00Z"));
    git(
      dir,
      ["-c", "commit.gpgsign=false", "merge", "side", "-s", "ours", "-m", "merge"],
      at("2026-10-11T21:00:00Z"),
    );
    write(
      dir,
      "architecture/baseline.json",
      baseline([
        { rule: "alpha", count: 9 },
        { rule: "beta", count: 8 },
      ]),
    );
    commitAt(dir, "period", { author: "2026-09-01T00:00:00Z", committer: "2026-10-12T00:00:00Z" });
    write(
      dir,
      "architecture/baseline.json",
      baseline([
        { rule: "alpha", count: 50 },
        { rule: "beta", count: 50 },
      ]),
    );
    commitAt(dir, "later", { author: "2026-10-12T00:00:00Z", committer: "2026-10-13T00:00:00Z" });
    const header = [...STATS, "alpha", "beta"];
    const file = pullsFile([]);
    expectTable(dir, args("2026-09-28", "2026-10-11", file), header, [
      empty("2026-09-28", ["n/a", "n/a"]),
      empty("2026-10-05", ["2", "0"]),
      empty("period", ["2", "0"]),
    ]);
  });
});

test("arch-trend prints n/a for an empty week and a zero declared", () => {
  withRepo((dir) => {
    seed(dir, []);
    const file = pullsFile([
      pull(1, "2026-10-13T00:00:00Z", ["packages/kit/src/a.ts"], KIT),
      pull(
        2,
        "2026-10-14T00:00:00Z",
        ["packages/kit/src/b.ts", "crates/gwen-core/src/lib.rs"],
        KIT,
      ),
      pull(3, "2026-10-20T00:00:00Z", paths(4, "c")),
    ]);
    expectTable(dir, args("2026-10-05", "2026-10-25", file), STATS, [
      empty("2026-10-05"),
      cells("2026-10-12", 2, "1.5", "2", "1.5", "2", "1.5", "2", 1, 1, 2, 1, "0.50"),
      cells("2026-10-19", 1, "4", "4", "4", "4", "1", "1", 0, 0, 0, 0, "n/a"),
      cells("period", 3, "2", "4", "2", "4", "1", "2", 1, 1, 2, 1, "0.50"),
    ]);
  });
});

test("arch-trend prints identical bytes and writes nothing", () => {
  withRepo((dir) => {
    seed(dir, [{ rule: "names", count: 4 }]);
    const file = pullsFile([pull(1, "2026-10-06T00:00:00Z", ["packages/kit/src/a.ts"], KIT)]);
    const argv = args("2026-10-05", "2026-10-11", file);
    const before = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
      env: cleanEnv(),
    });
    const first = run(dir, argv);
    const second = run(dir, argv);
    const status = spawnSync("git", ["status", "--porcelain"], {
      cwd: dir,
      encoding: "utf8",
      env: cleanEnv(),
    });
    const after = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
      env: cleanEnv(),
    });
    assert.match(first.stdout, /\| period \| 1 \|/);
    assert.equal(first.stdout, second.stdout);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(status.stdout, "");
    assert.equal(after.stdout, before.stdout);
  });
});

test("arch-trend counts every recorded pull on the default ref", () => {
  withRepo((dir) => {
    seed(dir, []);
    const file = pullsFile([pull(1, "2026-10-06T00:00:00Z", paths(1, "a"), "", "dev")]);
    const result = run(dir, ["--from", "2026-10-05", "--to", "2026-10-11", "--pulls", file]);
    assert.match(result.stdout, /\| period \| 1 \|/);
  });
});

test("arch-trend prints nearest-rank p90 below the max", () => {
  withRepo((dir) => {
    seed(dir, []);
    const recorded = Array.from({ length: 11 }, (_, index) => pull(index + 1, "2026-10-06T00:00:00Z", paths(index + 1, "f")));
    const result = run(dir, args("2026-10-05", "2026-10-11", pullsFile(recorded)));
    assert.match(result.stdout, /\| period \| 11 \| 6 \| 10 \|/);
  });
});
test("arch-trend ends the last week on the last second of the period", () => withRepo((dir) => {
  seed(dir, [{ rule: "alpha", count: 2 }], "2026-10-07T23:59:59Z");
  write(dir, "architecture/baseline.json", baseline([{ rule: "alpha", count: 9 }]));
  commitAt(dir, "next", at("2026-10-08T00:00:00Z"));
  expectTable(dir, args("2026-10-05", "2026-10-07", pullsFile([])), [...STATS, "alpha"], [empty("2026-10-05", ["2"]), empty("period", ["2"])]);
}));
