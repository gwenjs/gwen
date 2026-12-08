import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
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
    for (const file of trash.splice(mark)) rmSync(file, { recursive: true, force: true });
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
    multi,
    rust,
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
  return cells(week, 0, "n/a", "n/a", "n/a", "n/a", "n/a", "n/a", "0", "0", 0, 0, "n/a", rules);
}

function args(from, to, file, ref = "main") {
  return ["--from", from, "--to", to, "--ref", ref, "--pulls", file];
}

function run(dir, argv, env = cleanEnv()) {
  return spawnSync(process.execPath, [script, ...argv], { cwd: dir, encoding: "utf8", env });
}

const ghBin = join(root, "scripts/fixtures/arch-trend");

function period(from, to, ref = "main") {
  return ["--from", from, "--to", to, "--ref", ref];
}

function ghPull(number, mergedAt, names, body = "", base = "main", count = names.length) {
  return { number, mergedAt, baseRefName: base, body, changedFiles: count, names };
}

function ghSpec(rows) {
  const files = {};
  const list = rows.map((row) => {
    files[String(row.number)] = row.names;
    return {
      number: row.number,
      mergedAt: row.mergedAt,
      baseRefName: row.baseRefName,
      body: row.body,
      changedFiles: row.changedFiles,
    };
  });
  return { list: `${JSON.stringify(list)}\n`, files };
}

function ghEnv(spec) {
  const home = mkdtempSync(join(tmpdir(), "arch-trend-gh-"));
  trash.push(home);
  writeFileSync(join(home, "list.stdout"), spec.list);
  if (spec.stderr !== undefined) writeFileSync(join(home, "stderr"), spec.stderr);
  if (spec.exit !== undefined) writeFileSync(join(home, "exit"), `${spec.exit}\n`);
  for (const [number, names] of Object.entries(spec.files ?? {})) {
    mkdirSync(join(home, "files"), { recursive: true });
    writeFileSync(join(home, "files", number), names.length === 0 ? "" : `${names.join("\n")}\n`);
  }
  const env = cleanEnv();
  env.PATH = `${ghBin}${delimiter}${env.PATH ?? ""}`;
  env.ARCH_TREND_GH = home;
  return { env, home };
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
      cells("2026-10-05", 4, "1.5", "2", "1", "2", "1", "2", "0.25", "0.25", 2, 1, "0.50", [
        "5",
        "1",
      ]),
      cells("2026-10-12", 2, "15", "20", "15", "20", "1", "1", "0.00", "0.00", 0, 0, "n/a", [
        "5",
        "1",
      ]),
      cells("period", 6, "2", "20", "1.5", "20", "1", "2", "0.17", "0.17", 2, 1, "0.50", [
        "5",
        "1",
      ]),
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
    write(
      dir,
      "architecture/baseline.json",
      baseline([
        { rule: "alpha", count: 2 },
        { rule: "beta", count: 0 },
      ]),
    );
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
      cells("2026-10-12", 2, "1.5", "2", "1.5", "2", "1.5", "2", "0.50", "0.50", 2, 1, "0.50"),
      cells("2026-10-19", 1, "4", "4", "4", "4", "1", "1", "0.00", "0.00", 0, 0, "n/a"),
      cells("period", 3, "2", "4", "2", "4", "1", "2", "0.33", "0.33", 2, 1, "0.50"),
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

test("arch-trend prints nearest-rank p90 below the max", () => {
  withRepo((dir) => {
    seed(dir, []);
    const recorded = Array.from({ length: 11 }, (_, index) =>
      pull(index + 1, "2026-10-06T00:00:00Z", paths(index + 1, "f")),
    );
    const result = run(dir, args("2026-10-05", "2026-10-11", pullsFile(recorded)));
    assert.match(result.stdout, /\| period \| 11 \| 6 \| 10 \|/);
  });
});
test("arch-trend ends the last week on the last second of the period", () =>
  withRepo((dir) => {
    seed(dir, [{ rule: "alpha", count: 2 }], "2026-10-07T23:59:59Z");
    write(dir, "architecture/baseline.json", baseline([{ rule: "alpha", count: 9 }]));
    commitAt(dir, "next", at("2026-10-08T00:00:00Z"));
    expectTable(
      dir,
      args("2026-10-05", "2026-10-07", pullsFile([])),
      [...STATS, "alpha"],
      [empty("2026-10-05", ["2"]), empty("period", ["2"])],
    );
  }));

test("arch-trend reads pulls through gh with the same bytes as a recorded file", () => {
  withRepo((dir) => {
    seed(dir, [{ rule: "names", count: 4 }]);
    const recorded = [
      pull(1, "2026-10-06T00:00:00Z", ["packages/kit/src/a.ts"], KIT, "main"),
      pull(2, "2026-10-07T00:00:00Z", ["packages/kit/src/b.ts", "README.md"], "", "main"),
    ];
    const fileRun = run(dir, args("2026-10-05", "2026-10-11", pullsFile(recorded)));
    const { env, home } = ghEnv(
      ghSpec(
        recorded.map((row) =>
          ghPull(row.number, row.mergedAt, row.changedFiles, row.body, row.base),
        ),
      ),
    );
    const via = run(dir, period("2026-10-05", "2026-10-11"), env);
    assert.equal(via.stdout, fileRun.stdout);
    assert.equal(via.status, 0, via.stderr);
    assert.match(
      readFileSync(join(home, "calls"), "utf8"),
      /"pr","list","--state","merged","--base","main","--search","merged:2026-10-04\.\.2026-10-12","--limit","1000","--json","number,mergedAt,baseRefName,body,changedFiles"/,
    );
  });
});

test("arch-trend asks gh for files at repos/{owner}/{repo}/pulls/N/files", () => {
  withRepo((dir) => {
    seed(dir, []);
    const { env, home } = ghEnv(ghSpec([ghPull(9, "2026-10-06T00:00:00Z", paths(1, "a"))]));
    const result = run(dir, period("2026-10-05", "2026-10-11"), env);
    assert.match(
      readFileSync(join(home, "calls"), "utf8"),
      /"api","--paginate","repos\/\{owner\}\/\{repo\}\/pulls\/9\/files","--jq","\.\[\]\.filename"/,
    );
    assert.equal(result.status, 0, result.stderr);
  });
});

test("arch-trend reads a paginated listing of 176 files whole", () => {
  withRepo((dir) => {
    seed(dir, []);
    const { env } = ghEnv(ghSpec([ghPull(9, "2026-10-06T00:00:00Z", paths(176, "f"))]));
    const result = run(dir, period("2026-10-05", "2026-10-11"), env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\| period \| 1 \| 176 \|/);
  });
});

test("arch-trend exits 2 when gh fails", () => {
  withRepo((dir) => {
    seed(dir, []);
    const { env } = ghEnv({ list: "", exit: 1, stderr: "rate limit\nignored\n" });
    const result = run(dir, period("2026-10-05", "2026-10-11"), env);
    assert.equal(result.status, 2);
    assert.equal(result.stderr, "gh failed: rate limit\n");
    assert.equal(result.stdout, "");
  });
});

test("arch-trend exits 2 on gh output that is not JSON or lacks a base", () => {
  withRepo((dir) => {
    seed(dir, []);
    const bad = ghEnv({ list: "nope\n" });
    const first = run(dir, period("2026-10-05", "2026-10-11"), bad.env);
    assert.equal(first.status, 2);
    assert.equal(first.stderr, "gh output is non-JSON\n");
    const row = { number: 4, mergedAt: "2026-10-06T00:00:00Z", body: "", changedFiles: 1 };
    const missing = ghEnv({ list: `${JSON.stringify([row])}\n` });
    const second = run(dir, period("2026-10-05", "2026-10-11"), missing.env);
    assert.equal(second.status, 2);
    assert.equal(second.stderr, "pull #4 missing base\n");
  });
});

test("arch-trend defaults the ref to origin/v1-alpha and counts that base only", () => {
  withRepo((dir) => {
    seed(dir, []);
    const file = pullsFile([
      pull(1, "2026-10-06T00:00:00Z", paths(1, "a"), "", "v1-alpha"),
      pull(2, "2026-10-06T00:00:00Z", paths(4, "b"), "", "dev"),
    ]);
    const argv = ["--from", "2026-10-05", "--to", "2026-10-11", "--pulls", file];
    const missing = run(dir, argv);
    assert.equal(missing.status, 2);
    assert.equal(missing.stderr, "unknown ref origin/v1-alpha\n");
    assert.equal(missing.stdout, "");
    git(dir, ["update-ref", "refs/remotes/origin/v1-alpha", "HEAD"]);
    const result = run(dir, argv);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\| period \| 1 \| 1 \|/);
  });
});

test("arch-trend ignores a pull whose base is another branch", () => {
  withRepo((dir) => {
    seed(dir, []);
    const file = pullsFile([pull(1, "2026-10-06T00:00:00Z", paths(1, "a"), "", "dev")]);
    const result = run(dir, [
      "--from",
      "2026-10-05",
      "--to",
      "2026-10-11",
      "--ref",
      "main",
      "--pulls",
      file,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\| period \| 0 \|/);
  });
});

test("arch-trend rejects a truncated gh file list and passes 100 of 100", () => {
  withRepo((dir) => {
    seed(dir, []);
    const cut = ghEnv(
      ghSpec([ghPull(442, "2026-10-06T00:00:00Z", paths(100, "a"), "", "main", 176)]),
    );
    const rejected = run(dir, period("2026-10-05", "2026-10-11"), cut.env);
    assert.equal(rejected.status, 2);
    assert.equal(rejected.stderr, "truncated file list #442\n");
    const whole = ghEnv(ghSpec([ghPull(8, "2026-10-06T00:00:00Z", paths(100, "b"))]));
    const passed = run(dir, period("2026-10-05", "2026-10-11"), whole.env);
    assert.equal(passed.status, 0, passed.stderr);
  });
});

test("arch-trend clips the first and last week to the period", () => {
  withRepo((dir) => {
    seed(dir, []);
    const { env } = ghEnv(
      ghSpec([
        ghPull(1, "2026-10-06T00:00:00Z", paths(9, "a")),
        ghPull(2, "2026-10-07T00:00:00Z", paths(1, "b")),
        ghPull(3, "2026-10-13T00:00:00Z", paths(3, "c")),
        ghPull(4, "2026-10-14T00:00:00Z", paths(9, "d")),
      ]),
    );
    expectTable(
      dir,
      period("2026-10-07", "2026-10-13"),
      STATS,
      [
        cells("2026-10-05", 1, "1", "1", "1", "1", "1", "1", "0.00", "0.00", 0, 0, "n/a"),
        cells("2026-10-12", 1, "3", "3", "3", "3", "1", "1", "0.00", "0.00", 0, 0, "n/a"),
        cells("period", 2, "2", "3", "2", "3", "1", "1", "0.00", "0.00", 0, 0, "n/a"),
      ],
      env,
    );
  });
});

test("arch-trend prints one week row for a one-day period", () => {
  withRepo((dir) => {
    seed(dir, []);
    const { env } = ghEnv(
      ghSpec([
        ghPull(1, "2026-10-07T12:00:00Z", paths(8, "a")),
        ghPull(2, "2026-10-08T12:00:00Z", paths(2, "b")),
        ghPull(3, "2026-10-09T12:00:00Z", paths(8, "c")),
      ]),
    );
    expectTable(
      dir,
      period("2026-10-08", "2026-10-08"),
      STATS,
      [
        cells("2026-10-05", 1, "2", "2", "2", "2", "1", "1", "0.00", "0.00", 0, 0, "n/a"),
        cells("period", 1, "2", "2", "2", "2", "1", "1", "0.00", "0.00", 0, 0, "n/a"),
      ],
      env,
    );
  });
});

test("arch-trend exits 2 when the pull list reaches the limit", () => {
  withRepo((dir) => {
    seed(dir, []);
    const rows = Array.from({ length: 1000 }, (_, index) => ({
      number: index + 1,
      mergedAt: "2026-10-06T00:00:00Z",
      baseRefName: "main",
      body: "",
      changedFiles: 1,
    }));
    const { env } = ghEnv({ list: `${JSON.stringify(rows)}\n` });
    const result = run(dir, period("2026-10-05", "2026-10-11"), env);
    assert.equal(result.status, 2);
    assert.equal(result.stderr, "pull list truncated\n");
    assert.equal(result.stdout, "");
  });
});

test("arch-trend exits 2 naming each missing field of a gh row", () => {
  withRepo((dir) => {
    seed(dir, []);
    const cases = [
      [
        { mergedAt: "2026-10-06T00:00:00Z", baseRefName: "main", body: "", changedFiles: 1 },
        "pull missing number",
      ],
      [{ number: 3, baseRefName: "main", body: "", changedFiles: 1 }, "pull #3 missing mergedAt"],
      [
        { number: 3, mergedAt: "2026-10-06T00:00:00Z", baseRefName: "main", changedFiles: 1 },
        "pull #3 missing body",
      ],
      [
        {
          number: 3,
          mergedAt: "2026-10-06T00:00:00Z",
          baseRefName: "main",
          body: "",
          changedFiles: "x",
        },
        "pull #3 missing changedFilesCount",
      ],
    ];
    for (const [row, message] of cases) {
      const { env } = ghEnv({ list: `${JSON.stringify([row])}\n` });
      const result = run(dir, period("2026-10-05", "2026-10-11"), env);
      assert.equal(result.status, 2);
      assert.equal(result.stderr, `${message}\n`);
    }
  });
});

test("arch-trend exits 2 when from is after to without calling gh", () => {
  withRepo((dir) => {
    seed(dir, []);
    const { env, home } = ghEnv(ghSpec([ghPull(1, "2026-10-06T00:00:00Z", paths(1, "a"))]));
    const first = run(dir, period("2026-10-05", "2026-10-11"), env);
    assert.equal(first.status, 0, first.stderr);
    const calls = readFileSync(join(home, "calls"), "utf8");
    assert.match(calls, /"pr","list"/);
    const second = run(dir, ["--from", "2026-10-08", "--to", "2026-10-07", "--ref", "main"], env);
    assert.equal(second.status, 2);
    assert.equal(second.stderr, "from after to\n");
    assert.equal(second.stdout, "");
    assert.equal(readFileSync(join(home, "calls"), "utf8"), calls);
  });
});

test("arch-trend spreads an early week with the map at the tip of ref", () => {
  withRepo((dir) => {
    write(dir, "README.md", "week one\n");
    commitAt(dir, "week one", at("2026-10-06T12:00:00Z"));
    write(dir, "architecture/baseline.json", baseline([{ rule: "alpha", count: 4 }]));
    commitAt(dir, "baseline", at("2026-10-13T12:00:00Z"));
    write(dir, "architecture/map.json", `${JSON.stringify(MAP)}\n`);
    commitAt(dir, "map", at("2026-10-19T00:00:00Z"));
    const file = pullsFile([
      pull(
        1,
        "2026-10-06T00:00:00Z",
        ["packages/kit/src/a.ts", "crates/gwen-core/src/lib.rs"],
        KIT,
      ),
    ]);
    const header = [...STATS, "alpha"];
    expectTable(dir, args("2026-10-05", "2026-10-18", file), header, [
      cells("2026-10-05", 1, "2", "2", "2", "2", "2", "2", "1.00", "1.00", 1, 1, "1.00", ["n/a"]),
      empty("2026-10-12", ["4"]),
      cells("period", 1, "2", "2", "2", "2", "2", "2", "1.00", "1.00", 1, 1, "1.00", ["4"]),
    ]);
  });
});

test("arch-trend exits 2 when the map is missing at the tip of ref", () => {
  withRepo((dir) => {
    seed(dir, [{ rule: "alpha", count: 1 }]);
    git(dir, ["rm", "architecture/map.json"]);
    commitAt(dir, "drop map", at("2026-10-19T00:00:00Z"));
    const result = run(dir, args("2026-10-05", "2026-10-18", pullsFile([])));
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "map missing\n");
  });
});

test("arch-trend exits 2 when the map at the tip is not JSON", () => {
  withRepo((dir) => {
    seed(dir, [{ rule: "alpha", count: 1 }]);
    write(dir, "architecture/map.json", "not json\n");
    commitAt(dir, "bad map", at("2026-10-19T00:00:00Z"));
    const result = run(dir, args("2026-10-05", "2026-10-18", pullsFile([])));
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "map is non-JSON\n");
  });
});

test("arch-trend reads the map at the tip of ref, not HEAD", () => {
  withRepo((dir) => {
    write(dir, "README.md", "week\n");
    commitAt(dir, "week", at("2026-10-06T12:00:00Z"));
    write(dir, "architecture/map.json", `${JSON.stringify(MAP)}\n`);
    commitAt(dir, "tip map", at("2026-10-12T00:00:00Z"));
    git(dir, ["checkout", "-b", "side", "HEAD~1"]);
    const one = {
      units: [{ id: "@gwenjs/kit", kind: "package", path: "packages/kit", role: "tooling" }],
    };
    write(dir, "architecture/map.json", `${JSON.stringify(one)}\n`);
    commitAt(dir, "side map", at("2026-10-06T18:00:00Z"));
    const file = pullsFile([
      pull(
        1,
        "2026-10-06T00:00:00Z",
        ["packages/kit/src/a.ts", "crates/gwen-core/src/lib.rs"],
        KIT,
      ),
    ]);
    expectTable(dir, args("2026-10-05", "2026-10-11", file), STATS, [
      cells("2026-10-05", 1, "2", "2", "2", "2", "2", "2", "1.00", "1.00", 1, 1, "1.00"),
      cells("period", 1, "2", "2", "2", "2", "2", "2", "1.00", "1.00", 1, 1, "1.00"),
    ]);
  });
});

test("arch-trend prints multiUnit and rustAndTypeScript as shares of the week", () => {
  withRepo((dir) => {
    seed(dir, []);
    const file = pullsFile([
      pull(1, "2026-10-06T00:00:00Z", ["packages/kit/src/a.ts", "crates/gwen-core/src/lib.rs"]),
      pull(2, "2026-10-07T00:00:00Z", ["packages/kit/src/b.ts"]),
      pull(3, "2026-10-08T00:00:00Z", ["packages/kit/src/c.ts"]),
      pull(4, "2026-10-09T00:00:00Z", ["README.md"]),
    ]);
    expectTable(dir, args("2026-10-05", "2026-10-11", file), STATS, [
      cells("2026-10-05", 4, "1", "2", "1", "2", "1", "2", "0.25", "0.25", 0, 0, "n/a"),
      cells("period", 4, "1", "2", "1", "2", "1", "2", "0.25", "0.25", 0, 0, "n/a"),
    ]);
  });
});

test("arch-trend prints 1.00 when every pull request of the week is multi-unit", () => {
  withRepo((dir) => {
    seed(dir, []);
    const file = pullsFile([
      pull(1, "2026-10-06T00:00:00Z", ["packages/kit/src/a.ts", "crates/gwen-core/src/lib.rs"]),
      pull(2, "2026-10-07T00:00:00Z", ["packages/kit/src/b.ts", "crates/gwen-core/src/lib.rs"]),
    ]);
    expectTable(dir, args("2026-10-05", "2026-10-11", file), STATS, [
      cells("2026-10-05", 2, "2", "2", "2", "2", "2", "2", "1.00", "1.00", 0, 0, "n/a"),
      cells("period", 2, "2", "2", "2", "2", "2", "2", "1.00", "1.00", 0, 0, "n/a"),
    ]);
  });
});

test("arch-trend prints the period shares over all pull requests of the period", () => {
  withRepo((dir) => {
    seed(dir, []);
    const both = ["packages/kit/src/a.ts", "crates/gwen-core/src/lib.rs"];
    const file = pullsFile([
      pull(1, "2026-10-06T00:00:00Z", both),
      pull(2, "2026-10-07T00:00:00Z", ["packages/kit/src/b.ts", "crates/gwen-core/src/lib.rs"]),
      pull(3, "2026-10-13T00:00:00Z", both),
      pull(4, "2026-10-14T00:00:00Z", ["packages/kit/src/c.ts"]),
      pull(5, "2026-10-15T00:00:00Z", ["packages/kit/src/d.ts"]),
      pull(6, "2026-10-16T00:00:00Z", ["packages/kit/src/e.ts"]),
    ]);
    expectTable(dir, args("2026-10-05", "2026-10-18", file), STATS, [
      cells("2026-10-05", 2, "2", "2", "2", "2", "2", "2", "1.00", "1.00", 0, 0, "n/a"),
      cells("2026-10-12", 4, "1", "2", "1", "2", "1", "2", "0.25", "0.25", 0, 0, "n/a"),
      cells("period", 6, "1.5", "2", "1.5", "2", "1.5", "2", "0.50", "0.50", 0, 0, "n/a"),
    ]);
  });
});
