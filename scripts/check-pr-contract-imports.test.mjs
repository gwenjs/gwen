import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cleanEnv, commitFiles, git, initRepo } from "./move-proof-fixtures.mjs";

const CONTRACT_SCRIPT = fileURLToPath(new URL("./check-pr-contract.mjs", import.meta.url));
const SOURCE_TEST_ERROR = "a source file change needs a changed test file";
const BODY = [
  "## Acceptance -> test\n\n| Acceptance | Test |\n| --- | --- |\n| line | pure move |",
  "## Red proof\n\n| Test file | Command | Failing line |\n| --- | --- | --- |\n| scripts/other.mjs | git diff | AssertionError |",
  "## Breaking changes\n\nNone.",
  "## Blast radius\n\nNone.",
  "",
].join("\n\n");

const FORMER = "packages/kit/src/a.ts";
const PART = "packages/kit/src/b.ts";
const IMPORT = 'import type { Foo } from "pkg";';

test("main lifts on a split typescript file", () => {
  const dir = initRepo("pr-contract-imports-");
  try {
    const fixed = {
      "architecture/map.json": ['{"units":[],"rules":[]}'],
      "architecture/baseline.json": ['{"entries":[]}'],
    };
    const base = [IMPORT, "export const keep = 1;", "export function f(x: Foo) { return x; }"];
    commitFiles(dir, { ...fixed, [FORMER]: base }, "base");
    git(dir, ["branch", "base"]);
    const head = [IMPORT, "export const keep = 1;", 'export { f } from "./b";'];
    const part = [IMPORT, "export function f(x: Foo) { return x; }"];
    commitFiles(dir, { [FORMER]: head, [PART]: part }, "head");
    writeFileSync(join(dir, "body.md"), BODY);
    const args = [CONTRACT_SCRIPT, "--body-file", "body.md", "--title", "t"];
    const env = cleanEnv({ HYGIENE_BASE: "base" });
    const result = spawnSync(process.execPath, args, { cwd: dir, env, encoding: "utf8" });
    assert.equal(result.stderr.includes(SOURCE_TEST_ERROR), false, result.stderr);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim().split("\n").at(-1), "PR contract ok");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
