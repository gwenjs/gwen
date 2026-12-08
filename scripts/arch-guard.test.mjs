import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/arch-guard.mjs");
const BASELINE = "architecture/baseline.json";
const MAP = "architecture/map.json";
const FIX = "keep the import inside the unit";
const MAP_LABEL = "arch-map-" + "approved";

function git(dir, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  env.GIT_AUTHOR_NAME = "Fixture";
  env.GIT_AUTHOR_EMAIL = "fixture@example.com";
  env.GIT_COMMITTER_NAME = "Fixture";
  env.GIT_COMMITTER_EMAIL = "fixture@example.com";
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function write(dir, rel, text) {
  mkdirSync(join(dir, dirname(rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

function run(dir, bin, extra) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_") || key.startsWith("NODE_TEST") || key === "NODE_CHANNEL_FD")
      delete env[key];
  }
  env.PATH = `${bin}:${env.PATH ?? ""}`;
  env.HYGIENE_BASE = "base";
  env.PR_NUMBER = "12";
  env.PR_REPO = "gwenjs/gwen";
  env.GH_TOKEN = "fixture";
  env.GITHUB_TOKEN = "";
  env.GITHUB_STEP_SUMMARY = join(dir, "step-summary.txt");
  Object.assign(env, extra);
  return spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env });
}

function scenario(baseFiles, headFiles, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "arch-guard-"));
  try {
    git(dir, ["init", "-b", "base"]);
    for (const [rel, text] of Object.entries(baseFiles)) write(dir, rel, text);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "base"]);
    git(dir, ["checkout", "-b", "change"]);
    for (const [rel, text] of Object.entries(headFiles)) write(dir, rel, text);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "--allow-empty", "-m", "head"]);
    const bin = join(dir, "bin");
    const marker = join(dir, "gh-called");
    mkdirSync(bin);
    const exitCode = options.exitCode ?? 1;
    const labels = options.labels ?? [];
    const json = JSON.stringify({ labels: labels.map((name) => ({ name })) });
    writeFileSync(
      join(bin, "gh"),
      `#!/bin/sh\ntouch '${marker}'\nif [ ${exitCode} -ne 0 ]; then exit ${exitCode}; fi\nprintf '%s\\n' '${json}'\nexit 0\n`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    const result = run(dir, bin, options.env ?? {});
    const summaryFile = join(dir, "step-summary.txt");
    return {
      result,
      read: existsSync(marker),
      summary: existsSync(summaryFile) ? readFileSync(summaryFile, "utf8") : "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function unit(id, path) {
  return {
    id,
    kind: "package",
    path: path ?? `packages/${id.slice("@gwenjs/".length)}`,
    role: "core",
  };
}

function edge(id, from, allow, scope) {
  const rule = { id, kind: "edge", from, allow, record: "0008", fix: FIX };
  if (scope) rule.scope = scope;
  return rule;
}

function namesRule(id, from, allow) {
  return { id, kind: "names", from, allow, record: "0008", fix: FIX };
}

function entry(over = {}) {
  return {
    rule: "edge:@gwenjs/a",
    file: "packages/a/src/old.ts",
    to: "@gwenjs/b",
    from: "@gwenjs/a",
    count: 1,
    ...over,
  };
}

function stable() {
  return {
    units: [unit("@gwenjs/a"), unit("@gwenjs/b"), unit("@gwenjs/c")],
    rules: [
      edge("edge:@gwenjs/a", "@gwenjs/a", []),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
      edge("edge:@gwenjs/c", "@gwenjs/c", []),
    ],
  };
}

function tree(entries, units, rules) {
  return {
    [BASELINE]: `${JSON.stringify({ entries })}\n`,
    [MAP]: `${JSON.stringify({ units, rules })}\n`,
  };
}

function pair(baseEntries, headEntries, options) {
  const map = stable();
  return scenario(
    tree(baseEntries, map.units, map.rules),
    tree(headEntries, map.units, map.rules),
    options,
  );
}

function maps(baseRules, headRules, baseUnits, headUnits, options) {
  const units = baseUnits ?? [unit("@gwenjs/a"), unit("@gwenjs/b"), unit("@gwenjs/c")];
  return scenario(tree([], units, baseRules), tree([], headUnits ?? units, headRules), options);
}

test("a baseline entry added without the label fails and names it", () => {
  const added = pair([], [entry({ file: "packages/a/src/new.ts" })]);
  assert.equal(added.result.status, 1);
  assert.match(
    added.result.stderr,
    /rule edge:@gwenjs\/a file packages\/a\/src\/new.ts to @gwenjs\/b count 1/,
  );
  assert.equal(added.result.stderr.includes("arch-exception"), true);
  const higher = pair([entry({ count: 1 })], [entry({ count: 2 })]);
  assert.equal(higher.result.status, 1);
  assert.match(
    higher.result.stderr,
    /rule edge:@gwenjs\/a file packages\/a\/src\/old.ts to @gwenjs\/b count 2/,
  );
});

test("an added entry with label, ticket and reason passes and is in the summary", () => {
  const first = entry({ file: "packages/a/src/one.ts", ticket: "#12", reason: "tracked" });
  const second = entry({ file: "packages/a/src/two.ts", ticket: "#12", reason: "also tracked" });
  const done = pair([], [first, second], { exitCode: 0, labels: ["arch-exception"] });
  assert.equal(done.result.status, 0, done.result.stderr);
  assert.match(done.result.stdout, /packages\/a\/src\/one.ts/);
  assert.match(done.result.stdout, /packages\/a\/src\/two.ts/);
  assert.match(done.summary, /packages\/a\/src\/one.ts/);
  assert.match(done.summary, /packages\/a\/src\/two.ts/);
});

test("an added entry without ticket or reason fails even with the label", () => {
  const label = { exitCode: 0, labels: ["arch-exception"] };
  const missing = pair([], [entry({ file: "packages/a/src/missing.ts" })], label);
  assert.equal(missing.result.status, 1);
  assert.match(missing.result.stderr, /packages\/a\/src\/missing.ts/);
  const empty = pair(
    [],
    [entry({ file: "packages/a/src/empty.ts", ticket: "#12", reason: "" })],
    label,
  );
  assert.equal(empty.result.status, 1);
  assert.match(empty.result.stderr, /packages\/a\/src\/empty.ts/);
  const bare = pair(
    [],
    [entry({ file: "packages/a/src/bare.ts", ticket: "12", reason: "because" })],
    label,
  );
  assert.equal(bare.result.status, 1);
  assert.match(bare.result.stderr, /packages\/a\/src\/bare.ts/);
});

test("a baseline that only shrinks passes and reads no label", () => {
  const kept = entry({ file: "packages/a/src/keep.ts" });
  const goneA = entry({ file: "packages/a/src/gone-a.ts" });
  const goneB = entry({ file: "packages/a/src/gone-b.ts" });
  const lower = entry({ file: "packages/a/src/lower.ts", count: 2 });
  const shrunk = pair(
    [kept, goneA, goneB, lower],
    [kept, entry({ file: "packages/a/src/lower.ts", count: 1 })],
    { exitCode: 1 },
  );
  assert.equal(shrunk.result.status, 0, shrunk.result.stderr);
  assert.equal(shrunk.read, false);
});

test("a loosened map fails without the map label", () => {
  const rules = [
    edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"]),
    edge("edge:@gwenjs/b", "@gwenjs/b", []),
    edge("edge:@gwenjs/c", "@gwenjs/c", []),
  ];
  const gained = maps(rules, [
    edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b", "@gwenjs/c"]),
    edge("edge:@gwenjs/b", "@gwenjs/b", []),
    edge("edge:@gwenjs/c", "@gwenjs/c", []),
  ]);
  assert.equal(gained.result.status, 1);
  assert.match(gained.result.stderr, /edge-allowed edge:@gwenjs\/a @gwenjs\/a -> @gwenjs\/c/);
  assert.equal(gained.result.stderr.includes(MAP_LABEL), true);
  const removed = maps(rules, [
    edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"]),
    edge("edge:@gwenjs/c", "@gwenjs/c", []),
  ]);
  assert.equal(removed.result.status, 1);
  assert.match(removed.result.stderr, /rule-removed edge:@gwenjs\/b/);
  const added = maps(
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), edge("edge:@gwenjs/b", "@gwenjs/b", [])],
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), edge("edge:@gwenjs/b", "@gwenjs/b", [])],
    [unit("@gwenjs/a"), unit("@gwenjs/b")],
    [unit("@gwenjs/a"), unit("@gwenjs/b"), unit("@gwenjs/c")],
  );
  assert.equal(added.result.status, 1);
  assert.match(added.result.stderr, /unit-added @gwenjs\/c/);
  const moved = maps(
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), edge("edge:@gwenjs/b", "@gwenjs/b", [])],
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), edge("edge:@gwenjs/b", "@gwenjs/b", [])],
    [unit("@gwenjs/a", "packages/a"), unit("@gwenjs/b")],
    [unit("@gwenjs/a", "packages/moved"), unit("@gwenjs/b")],
  );
  assert.equal(moved.result.status, 1);
  assert.match(moved.result.stderr, /unit-changed @gwenjs\/a/);
});

test("an edge rule scope from test to all fails without the map label", () => {
  const opened = maps(
    [
      edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"], "test"),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
    ],
    [
      edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"], "all"),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
    ],
  );
  assert.equal(opened.result.status, 1);
  assert.match(opened.result.stderr, /edge:@gwenjs\/a/);
  assert.match(opened.result.stderr, /@gwenjs\/a -> @gwenjs\/b/);
});

test("a tightened map passes with no label", () => {
  const lost = maps(
    [
      edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b", "@gwenjs/c"]),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
      edge("edge:@gwenjs/c", "@gwenjs/c", []),
    ],
    [
      edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"]),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
      edge("edge:@gwenjs/c", "@gwenjs/c", []),
    ],
    undefined,
    undefined,
    { exitCode: 1 },
  );
  assert.equal(lost.result.status, 0, lost.result.stderr);
  const dropped = maps(
    [
      edge("edge:@gwenjs/a", "@gwenjs/a", []),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
      edge("edge:@gwenjs/c", "@gwenjs/c", []),
    ],
    [
      edge("edge:@gwenjs/a", "@gwenjs/a", []),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
      edge("edge:@gwenjs/c", "@gwenjs/c", []),
    ],
    [unit("@gwenjs/a"), unit("@gwenjs/b"), unit("@gwenjs/c")],
    [unit("@gwenjs/a"), unit("@gwenjs/b")],
    { exitCode: 1 },
  );
  assert.equal(dropped.result.status, 0, dropped.result.stderr);
});

test("an edge rule scope from all to test passes with no label", () => {
  const closed = maps(
    [
      edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"], "all"),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
    ],
    [
      edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"], "test"),
      edge("edge:@gwenjs/b", "@gwenjs/b", []),
    ],
    undefined,
    undefined,
    { exitCode: 1 },
  );
  assert.equal(closed.result.status, 0, closed.result.stderr);
});

test("a file moved inside its unit needs no label", () => {
  const moved = pair(
    [entry({ file: "packages/a/src/old.ts" })],
    [entry({ file: "packages/a/src/new.ts" })],
    { exitCode: 1 },
  );
  assert.equal(moved.result.status, 0, moved.result.stderr);
  assert.equal(moved.read, false);
});

test("a file moved to another unit counts as growth and needs the label", () => {
  const moved = pair(
    [entry({ file: "packages/a/src/old.ts", from: "@gwenjs/a" })],
    [entry({ file: "packages/b/src/old.ts", from: "@gwenjs/b" })],
  );
  assert.equal(moved.result.status, 1);
  assert.match(moved.result.stderr, /packages\/b\/src\/old.ts/);
  assert.equal(moved.result.stderr.includes("arch-exception"), true);
});

test("an unreadable label fails the guard when the baseline grew", () => {
  const grew = pair([], [entry({ file: "packages/a/src/new.ts" })], { exitCode: 1 });
  assert.equal(grew.result.status, 1);
  const quiet = pair([entry()], [entry()], { exitCode: 1 });
  assert.equal(quiet.result.status, 0, quiet.result.stderr);
});

test("a names set that gains a unit is a map loosening", () => {
  const gained = maps(
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), namesRule("names", "@gwenjs/a", [])],
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), namesRule("names", "@gwenjs/a", ["@gwenjs/b"])],
  );
  assert.equal(gained.result.status, 1);
  assert.match(gained.result.stderr, /edge-allowed names @gwenjs\/a -> @gwenjs\/b \(names\)/);
  const removed = maps(
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), namesRule("names", "@gwenjs/a", [])],
    [edge("edge:@gwenjs/a", "@gwenjs/a", [])],
  );
  assert.equal(removed.result.status, 1);
  assert.match(removed.result.stderr, /rule-removed names/);
});

test("an invalid head baseline fails even with both labels", () => {
  const map = stable();
  const base = tree([entry()], map.units, map.rules);
  const head = tree([entry()], map.units, map.rules);
  head[BASELINE] = "{\n";
  const broken = scenario(base, head, {
    exitCode: 0,
    labels: ["arch-exception", MAP_LABEL],
  });
  assert.equal(broken.result.status, 1);
  assert.match(broken.result.stderr, /invalid JSON/);
});

test("a baseline absent at base counts as empty", () => {
  const map = stable();
  const present = entry({ file: "packages/a/src/new.ts" });
  const absent = scenario(
    { [MAP]: `${JSON.stringify({ units: map.units, rules: map.rules })}\n` },
    tree([present], map.units, map.rules),
    { exitCode: 1 },
  );
  assert.equal(absent.result.status, 1);
  assert.match(absent.result.stderr, /packages\/a\/src\/new.ts/);
  assert.match(absent.result.stderr, /count 1/);
});

test("a git read failure keeps the label required", () => {
  const map = stable();
  const body = tree([entry()], map.units, map.rules);
  const denied = scenario(body, body, { exitCode: 1, env: { HYGIENE_BASE: "no-such-ref" } });
  assert.equal(denied.result.status, 1);
  assert.equal(denied.result.stderr.includes("arch-exception"), true);
  const allowed = scenario(body, body, {
    exitCode: 0,
    labels: ["arch-exception", MAP_LABEL],
    env: { HYGIENE_BASE: "no-such-ref" },
  });
  assert.equal(allowed.result.status, 0, allowed.result.stderr);
});
