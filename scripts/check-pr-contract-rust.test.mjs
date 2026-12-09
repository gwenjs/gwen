import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cleanEnv, commitFiles, git, initRepo, rustSplit } from "./move-proof-fixtures.mjs";

const CONTRACT_SCRIPT = fileURLToPath(new URL("./check-pr-contract.mjs", import.meta.url));
const SOURCE_TEST_ERROR = "a source file change needs a changed test file";
const BODY = [
  "## Acceptance -> test\n\n| Acceptance | Test |\n| --- | --- |\n| line | pure move |",
  "## Red proof\n\n| Test file | Command | Failing line |\n| --- | --- | --- |\n| scripts/other.mjs | git diff | AssertionError |",
  "## Breaking changes\n\nNone.",
  "## Blast radius\n\nNone.",
  "",
].join("\n\n");

test("contract check on a split ok", () => {
  const split = rustSplit();
  const dir = initRepo("pr-contract-rust-");
  try {
    const fixed = {
      "architecture/map.json": ['{"units":[],"rules":[]}'],
      "architecture/baseline.json": ['{"entries":[]}'],
    };
    commitFiles(dir, { ...fixed, [split.former]: split.baseLines }, "base");
    git(dir, ["branch", "base"]);
    commitFiles(dir, { [split.former]: split.afterLines, [split.child]: split.childLines }, "head");
    writeFileSync(join(dir, "body.md"), BODY);
    const args = [CONTRACT_SCRIPT, "--body-file", "body.md", "--title", "t"];
    const env = cleanEnv({ HYGIENE_BASE: "base" });
    const result = spawnSync(process.execPath, args, { cwd: dir, env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr.includes(SOURCE_TEST_ERROR), false);
    assert.equal(result.stdout.trim().split("\n").at(-1), "PR contract ok");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
