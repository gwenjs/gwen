import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findDiffViolations } from "./check-diff-hygiene.mjs";
import { cleanEnv, commitFiles, git, initRepo, RUST_FNS, RUST_IMPL, rustSplit } from "./move-proof-fixtures.mjs";

const HYGIENE = fileURLToPath(new URL("./check-diff-hygiene.mjs", import.meta.url));
const BAD = "        self.0.unwrap()";
const BAD_FNS = RUST_FNS.map((line) => (line === "        1" ? BAD : line));

// Commit the base, then the split on a branch `topic`; with `advance`, `main`
// then moves on and HYGIENE_BASE names its tip. Returns the hygiene main run.
function runSplit(split, advance) {
  const dir = initRepo("hygiene-rust-");
  try {
    commitFiles(dir, { [split.former]: split.baseLines }, "base");
    const fork = git(dir, ["rev-parse", "HEAD"]);
    git(dir, ["checkout", "-b", "topic"]);
    commitFiles(dir, { [split.former]: split.afterLines, [split.child]: split.childLines }, "split");
    if (advance) {
      git(dir, ["checkout", "main"]);
      const moved = split.baseLines.map((line) => (line === RUST_IMPL ? "impl Other {" : line));
      commitFiles(dir, { [split.former]: moved }, "advance");
      git(dir, ["checkout", "topic"]);
    }
    const env = cleanEnv({ HYGIENE_BASE: advance ? "main" : fork, GITHUB_STEP_SUMMARY: "" });
    return spawnSync(process.execPath, [HYGIENE], { cwd: dir, env, encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertSplitOk(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /edited 0/);
  assert.match(result.stdout, /diff hygiene ok/);
}

test("findDiffViolations skips the split", () => {
  const { diff, baseText, child } = rustSplit({ fns: BAD_FNS });
  assert.deepEqual(findDiffViolations(diff, [], null, new Set(), baseText), []);
  assert.deepEqual(findDiffViolations(diff), [{ file: child, rule: "unwrap", text: BAD }]);
});

test("hygiene main on a split ok", () => {
  const result = runSplit(rustSplit({ fns: BAD_FNS }), false);
  assertSplitOk(result);
  assert.equal(`${result.stdout}${result.stderr}`.includes("unwrap"), false);
});

test("hygiene reads base text at the merge base", () => {
  assertSplitOk(runSplit(rustSplit({ fns: BAD_FNS }), true));
});

test("hygiene absent path gives no entry", () => {
  const result = runSplit(rustSplit({ fns: BAD_FNS }), false);
  assertSplitOk(result);
  assert.equal(result.stderr, "");
});
