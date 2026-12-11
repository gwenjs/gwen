import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { reviewPrContract } from "./check-pr-contract.mjs";
import { loadStructural } from "./check-pr-contract-structural.mjs";
import { move } from "./move-proof-fixtures.mjs";
import { moveProof } from "./move-proof.mjs";

const CONTRACT_SCRIPT = fileURLToPath(new URL("./check-pr-contract.mjs", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCE_TEST_ERROR = "a source file change needs a changed test file";
const SELF = "scripts/check-pr-contract-moved.test.mjs";
const greenRun = { violations: [], stale: [] };

const OLD_PATH = "packages/kit/tests/a.test.ts";
const NEW_PATH = "packages/kit/tests/unit/a.test.ts";
const OTHER_OLD = "packages/kit/tests/b.test.ts";
const OTHER_NEW = "packages/kit/tests/unit/b.test.ts";

function testSource(name, expected, depth) {
  return [
    `import { x } from "${depth}src/x";`,
    `import type { T } from "${depth}src/t";`,
    "",
    `describe("${name}", () => {`,
    '  it("one", () => {',
    `    expect(x).toBe(${expected});`,
    "  });",
    "});",
    "",
  ].join("\n");
}

function body(cell, row) {
  const head = "## Acceptance -> test\n\n| Acceptance | Test |\n| --- | --- |";
  const proof = "## Red proof\n\n| Test file | Command | Failing line |\n| --- | --- | --- |";
  const tail = "## Breaking changes\n\nNone.\n\n## Blast radius\n\nNone.\n";
  return `${head}\n| line | ${cell} |\n\n${proof}\n${row}\n\n${tail}`;
}

function judge(text, diff, changedFiles, changedTestFiles) {
  return reviewPrContract({
    title: "test(kit): move tests",
    body: text,
    exists: (file) => file === SELF,
    changedTestFiles,
    changedFiles,
    structural: { moveProof: moveProof(diff), headRun: greenRun },
  });
}

test("matched test file needs no row", () => {
  const diff = move(
    OLD_PATH,
    testSource("a", 1, "../"),
    NEW_PATH,
    testSource("a", 1, "../../"),
  );
  const proof = moveProof(diff);
  assert.equal(proof.tests?.find((entry) => entry.file === NEW_PATH)?.moved, 5);
  const shell = body("pure move", "| scripts/other.mjs | git diff | AssertionError |");
  assert.deepEqual(judge(shell, diff, [NEW_PATH], [NEW_PATH]), []);
  const empty = body("pure move", "");
  assert.deepEqual(judge(empty, diff, [NEW_PATH], [NEW_PATH]), ["Red proof table has no row"]);
  const edit = [
    "diff --git a/packages/kit/src/p.ts b/packages/kit/src/p.ts",
    "--- a/packages/kit/src/p.ts",
    "+++ b/packages/kit/src/p.ts",
    "@@ -1 +1 @@",
    "-export const p = 1;",
    "+export const p = 2;",
  ].join("\n");
  const errors = judge(shell, `${diff}${edit}\n`, [NEW_PATH, "packages/kit/src/p.ts"], [NEW_PATH]);
  assert.ok(errors.includes(SOURCE_TEST_ERROR), errors.join("\n"));
});

test("changed assertion needs a row", () => {
  const diff = move(
    OLD_PATH,
    testSource("a", 1, "../"),
    NEW_PATH,
    testSource("a", 2, "../../"),
  );
  const entries = moveProof(diff).tests ?? [];
  assert.deepEqual(entries.find((entry) => entry.file === OLD_PATH)?.failures, []);
  const failures = entries.find((entry) => entry.file === NEW_PATH)?.failures ?? [];
  assert.deepEqual(
    failures.map((failure) => [failure.side, failure.line, failure.text]),
    [["added", 6, "    expect(x).toBe(2);"]],
  );
  const cell = `${SELF}::changed assertion needs a row`;
  const missing = body(cell, "| scripts/other.mjs | git diff | AssertionError |");
  assert.deepEqual(judge(missing, diff, [NEW_PATH], [NEW_PATH]), [
    `Red proof table is missing a row for ${NEW_PATH}`,
  ]);
  const withRow = body(cell, `| ${NEW_PATH} | git diff | AssertionError |`);
  assert.deepEqual(judge(withRow, diff, [NEW_PATH], [NEW_PATH]), []);
});

test("a line dropped from the old test file lifts nothing", () => {
  const dropped = `${testSource("a", 1, "../")}it("two", () => {});\n`;
  const diff = move(OLD_PATH, dropped, NEW_PATH, testSource("a", 1, "../../"));
  const entries = moveProof(diff).tests ?? [];
  assert.deepEqual(
    entries.map((entry) => [entry.file, entry.moved > 0, entry.failures.length]),
    [
      [OLD_PATH, false, 1],
      [NEW_PATH, true, 0],
    ],
  );
  const shell = body("pure move", "| scripts/other.mjs | git diff | AssertionError |");
  assert.ok(judge(shell, diff, [NEW_PATH], [NEW_PATH]).includes(SOURCE_TEST_ERROR));
});

function gitEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  return { ...env, ...extra };
}

function git(cwd, args) {
  const pre = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];
  const result = spawnSync("git", [...pre, ...args], { cwd, env: gitEnv(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(" ")}`);
}

function writeRel(cwd, rel, text) {
  mkdirSync(join(cwd, rel, ".."), { recursive: true });
  writeFileSync(join(cwd, rel), text);
}

function commitAll(cwd, message) {
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "-m", message]);
}

const ARCH_MAP = JSON.stringify({
  units: [
    { id: "@gwenjs/kit", kind: "package", path: "packages/kit", role: "tooling" },
    { id: "@gwenjs/core", kind: "package", path: "packages/core", role: "core" },
  ],
  rules: [{ id: "edge:x", kind: "edge", from: "@gwenjs/kit", allow: [], record: "8", fix: "x" }],
});

function baseRepo(files) {
  const cwd = mkdtempSync(join(tmpdir(), "pr-contract-moved-"));
  git(cwd, ["init", "-b", "main"]);
  const fixed = {
    "architecture/map.json": `${ARCH_MAP}\n`,
    "architecture/baseline.json": '{"entries":[]}\n',
    "packages/kit/package.json": '{"name":"@gwenjs/kit"}\n',
    "packages/core/package.json": '{"name":"@gwenjs/core"}\n',
  };
  for (const [rel, text] of Object.entries({ ...fixed, ...files })) writeRel(cwd, rel, text);
  commitAll(cwd, "base");
  git(cwd, ["branch", "base"]);
  return cwd;
}

const OTHER_ROW = "| scripts/other.mjs | git diff | AssertionError |";

/** Build a base repo, apply `head` to it, commit, run the contract main. */
function runMain(files, head, row) {
  const cwd = baseRepo(files);
  try {
    head(cwd);
    commitAll(cwd, "head");
    writeFileSync(join(cwd, "body.md"), body("pure move", row));
    const args = [CONTRACT_SCRIPT, "--body-file", "body.md", "--title", "t"];
    const env = gitEnv({ HYGIENE_BASE: "base" });
    return spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

const BASE_FILES = {
  [OLD_PATH]: testSource("a", 1, "../"),
  [OTHER_OLD]: testSource("b", 5, "../"),
};

function moveBoth(expected) {
  return (cwd) => {
    for (const rel of [OLD_PATH, OTHER_OLD]) rmSync(join(cwd, rel));
    writeRel(cwd, NEW_PATH, testSource("a", expected, "../../"));
    writeRel(cwd, OTHER_NEW, testSource("b", 5, "../../"));
  };
}

const lastLine = (result) => (result.stdout ?? "").trim().split("\n").at(-1);

test("main accepts two moved test files", () => {
  const result = runMain(BASE_FILES, moveBoth(1), OTHER_ROW);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(lastLine(result), "PR contract ok");
});

test("main refuses one changed assertion", () => {
  const row = `| ${OTHER_NEW} | git diff | AssertionError |`;
  const result = runMain(BASE_FILES, moveBoth(2), row);
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`pr-contract: Red proof table is missing a row for ${NEW_PATH}`));
  assert.equal(result.stderr.includes(`${NEW_PATH}:6`), false);
  assert.match(result.stdout, new RegExp(`${NEW_PATH}:6 {5}expect\\(x\\)\\.toBe\\(2\\);`));
});

test("main accepts a byte-identical move", () => {
  const head = (cwd) => {
    rmSync(join(cwd, OLD_PATH));
    writeRel(cwd, NEW_PATH, testSource("a", 1, "../"));
  };
  const result = runMain({ [OLD_PATH]: testSource("a", 1, "../") }, head, OTHER_ROW);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(lastLine(result), "PR contract ok");
});

const ADDED = "packages/kit/tests/new.test.ts";

test("an ordinary added test file prints no move failure", () => {
  const head = (cwd) => {
    moveBoth(2)(cwd);
    writeRel(cwd, ADDED, "const unrelated = 1;\n");
  };
  const result = runMain(BASE_FILES, head, `| ${ADDED} | git diff | AssertionError |`);
  assert.match(result.stdout, new RegExp(`${NEW_PATH}:6 `));
  assert.equal(result.stdout.includes(`${ADDED}:`), false, result.stdout);
});

test("loadStructural skips a diff with no moved test file", () => {
  const cwd = baseRepo({});
  const saved = process.env.HYGIENE_BASE;
  try {
    writeRel(cwd, ADDED, "const unrelated = 1;\n");
    commitAll(cwd, "head");
    process.env.HYGIENE_BASE = "base";
    assert.equal(loadStructural(cwd, [ADDED], [ADDED]).structural, undefined);
  } finally {
    if (saved === undefined) delete process.env.HYGIENE_BASE;
    else process.env.HYGIENE_BASE = saved;
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("loadStructural does not report a size row as stale", () => {
  const big = "packages/kit/src/big.ts";
  const edge = { rule: "edge:x", file: "packages/kit/src/a.ts", to: "@gwenjs/core", from: "@gwenjs/kit", count: 1 };
  const size = { rule: "size:ts", file: big, to: "@gwenjs/kit", from: "@gwenjs/kit", count: 3 };
  const map = JSON.parse(ARCH_MAP);
  map.rules.push({ id: "size:ts", kind: "size", max: 2, record: "0010", fix: "split" });
  const cwd = baseRepo({
    "architecture/map.json": `${JSON.stringify(map)}\n`,
    "architecture/baseline.json": `${JSON.stringify({ entries: [edge, size] })}\n`,
    [big]: "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n",
  });
  const saved = process.env.HYGIENE_BASE;
  try {
    const changed = "packages/kit/src/other.ts";
    writeRel(cwd, changed, "export const other = 1;\n");
    commitAll(cwd, "head");
    process.env.HYGIENE_BASE = "base";
    const run = loadStructural(cwd, [changed], []).structural?.headRun;
    assert.deepEqual(run?.stale, [edge]);
  } finally {
    if (saved === undefined) delete process.env.HYGIENE_BASE;
    else process.env.HYGIENE_BASE = saved;
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("docs state the matched file rule", () => {
  const claude = readFileSync(join(REPO_ROOT, "CLAUDE.md"), "utf8");
  const header = readFileSync(join(REPO_ROOT, "scripts/check-pr-contract.mjs"), "utf8")
    .split("\n")
    .slice(0, 30)
    .join("\n");
  for (const text of [claude, header]) {
    assert.match(text, /matched test file/);
    assert.match(text, /move proof/);
  }
});
