import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { reviewPrContract } from "./check-pr-contract.mjs";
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

function deleteFile(file, text) {
  const lines = text.replace(/\n$/, "").split("\n");
  return [
    `diff --git a/${file} b/${file}`,
    "deleted file mode 100644",
    `--- a/${file}`,
    "+++ /dev/null",
    `@@ -1,${lines.length} +0,0 @@`,
    ...lines.map((line) => `-${line}`),
  ].join("\n");
}

function addFile(file, text) {
  const lines = text.replace(/\n$/, "").split("\n");
  return [
    `diff --git a/${file} b/${file}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join("\n");
}

function moveDiff(oldFile, oldText, newFile, newText) {
  return `${deleteFile(oldFile, oldText)}\n${addFile(newFile, newText)}\n`;
}

function body(cell, row) {
  return [
    "## Acceptance -> test",
    "",
    "| Acceptance | Test |",
    "| --- | --- |",
    `| line | ${cell} |`,
    "",
    "## Red proof",
    "",
    "| Test file | Command | Failing line |",
    "| --- | --- | --- |",
    row,
    "",
    "## Breaking changes",
    "",
    "None.",
    "",
    "## Blast radius",
    "",
    "None.",
    "",
  ].join("\n");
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
  const diff = moveDiff(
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
  const diff = moveDiff(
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
  const diff = moveDiff(OLD_PATH, dropped, NEW_PATH, testSource("a", 1, "../../"));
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
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("GIT_")) continue;
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

function git(cwd, args) {
  const result = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
    { cwd, env: gitEnv(), encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(" ")}`);
}

function writeRel(cwd, rel, text) {
  mkdirSync(join(cwd, rel, ".."), { recursive: true });
  writeFileSync(join(cwd, rel), text);
}

function removeRel(cwd, rel) {
  rmSync(join(cwd, rel), { force: true });
}

function commitAll(cwd, message) {
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "-m", message]);
}

function archMap() {
  return {
    units: [
      { id: "@gwenjs/kit", kind: "package", path: "packages/kit", role: "tooling" },
      { id: "@gwenjs/core", kind: "package", path: "packages/core", role: "core" },
    ],
    rules: [
      {
        id: "edge:@gwenjs/kit",
        kind: "edge",
        from: "@gwenjs/kit",
        allow: [],
        record: "0008",
        fix: "x",
      },
    ],
  };
}

function baseRepo(files) {
  const cwd = mkdtempSync(join(tmpdir(), "pr-contract-moved-"));
  git(cwd, ["init", "-b", "main"]);
  writeRel(cwd, "architecture/map.json", `${JSON.stringify(archMap())}\n`);
  writeRel(cwd, "architecture/baseline.json", '{"entries":[]}\n');
  writeRel(cwd, "packages/kit/package.json", '{"name":"@gwenjs/kit"}\n');
  writeRel(cwd, "packages/core/package.json", '{"name":"@gwenjs/core"}\n');
  for (const [rel, text] of Object.entries(files)) writeRel(cwd, rel, text);
  commitAll(cwd, "base");
  git(cwd, ["branch", "base"]);
  return cwd;
}

function runMain(cwd, text) {
  const bodyFile = join(cwd, "body.md");
  writeFileSync(bodyFile, text);
  return spawnSync(process.execPath, [CONTRACT_SCRIPT, "--body-file", bodyFile, "--title", "t"], {
    cwd,
    env: gitEnv({ HYGIENE_BASE: "base" }),
    encoding: "utf8",
  });
}

function moveBoth(cwd, changedAssertion) {
  for (const rel of [OLD_PATH, OTHER_OLD]) removeRel(cwd, rel);
  writeRel(cwd, NEW_PATH, testSource("a", changedAssertion ? 2 : 1, "../../"));
  writeRel(cwd, OTHER_NEW, testSource("b", 5, "../../"));
  commitAll(cwd, "head");
}

const BASE_FILES = {
  [OLD_PATH]: testSource("a", 1, "../"),
  [OTHER_OLD]: testSource("b", 5, "../"),
};

test("main accepts two moved test files", () => {
  const cwd = baseRepo(BASE_FILES);
  try {
    moveBoth(cwd, false);
    const result = runMain(
      cwd,
      body("pure move", "| scripts/other.mjs | git diff | AssertionError |"),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal((result.stdout ?? "").trim().split("\n").at(-1), "PR contract ok");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("main refuses one changed assertion", () => {
  const cwd = baseRepo(BASE_FILES);
  try {
    moveBoth(cwd, true);
    const result = runMain(cwd, body("pure move", `| ${OTHER_NEW} | git diff | AssertionError |`));
    assert.equal(result.status, 1);
    assert.match(
      result.stderr ?? "",
      new RegExp(`pr-contract: Red proof table is missing a row for ${NEW_PATH}`),
    );
    assert.equal((result.stderr ?? "").includes(`${NEW_PATH}:6`), false);
    assert.match(result.stdout ?? "", new RegExp(`${NEW_PATH}:6 {5}expect\\(x\\)\\.toBe\\(2\\);`));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("main accepts a byte-identical move", () => {
  const cwd = baseRepo({ [OLD_PATH]: testSource("a", 1, "../") });
  try {
    removeRel(cwd, OLD_PATH);
    writeRel(cwd, NEW_PATH, testSource("a", 1, "../"));
    commitAll(cwd, "head");
    const result = runMain(
      cwd,
      body("pure move", "| scripts/other.mjs | git diff | AssertionError |"),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal((result.stdout ?? "").trim().split("\n").at(-1), "PR contract ok");
  } finally {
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
