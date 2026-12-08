import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gitEnv } from "./generated-files.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF = "scripts/wasm-golden-gone.test.mjs";
const PIN = "scripts/check-ci-workflow.test.mjs";
const SCRIPT = "scripts/wasm-factory-golden.mjs";

/**
 * @param {string[]} args
 * @returns {string[]}
 */
function git(args) {
  const run = spawnSync("git", args, { cwd: repo, encoding: "utf8", env: gitEnv() });
  assert.ok(run.status === 0 || run.status === 1, `git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.split("\n").filter((line) => line !== "");
}

/**
 * Tracked files whose text names the old golden script.
 * @param {string[]} skip
 * @returns {string[]}
 */
function namingFiles(skip) {
  return git(["grep", "-l", "-I", "-F", "wasm-factory-golden"]).filter(
    (file) => !skip.includes(file),
  );
}

test("the golden script is gone", () => {
  assert.deepEqual(git(["ls-files", "--", SCRIPT]), [], "golden script still tracked");
  assert.equal(existsSync(path.join(repo, SCRIPT)), false, `${SCRIPT} still on disk`);
});

test("no tracked file but two names the old golden script", () => {
  assert.ok(namingFiles([]).includes(PIN), "scan does not see the glue-shape pin");
  assert.deepEqual(namingFiles([SELF, PIN]), []);
});
