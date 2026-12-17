import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { allowedBudget } from "./check-wasm-size.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/bundle-gate-summary.mjs");

/** @param {string} measured */
function run(measured) {
  return spawnSync(process.execPath, [script, "--measured", measured], {
    cwd: root,
    encoding: "utf8",
  });
}

// The budget comes from the file, so a budget bump never turns this test red.
const budgets = JSON.parse(
  readFileSync(join(root, "packages/vite/tests/fixtures/bundle-budget.json"), "utf8"),
);
const allowed = (variant) => allowedBudget(budgets[variant].jsGzipBytes);

test("prints bytes and budget of the three variants", () => {
  const result = run('{"light":56000,"physics2d":69000,"physics3d":86000}');
  assert.equal(result.stderr, "");
  assert.equal(result.status, 0);
  assert.equal(
    result.stdout,
    [
      "| variant | JS gzip bytes | budget |",
      "| --- | ---: | ---: |",
      `| light | 56000 | ${allowed("light")} |`,
      `| physics2d | 69000 | ${allowed("physics2d")} |`,
      `| physics3d | 86000 | ${allowed("physics3d")} |`,
      "",
    ].join("\n"),
  );
});

test("rejects invalid JSON and a missing variant", () => {
  const invalid = run("{not json");
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr.trim(), "bundle-gate-summary: --measured is not valid JSON");
  assert.equal(invalid.stdout, "");
  const missing = run('{"light":56000,"physics2d":69000}');
  assert.equal(missing.status, 1);
  assert.equal(
    missing.stderr.trim(),
    'bundle-gate-summary: missing variant "physics3d" in --measured',
  );
  assert.equal(missing.stdout, "");
});
