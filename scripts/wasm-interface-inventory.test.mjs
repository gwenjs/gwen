import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** @param {string} rel */
function repoText(rel) {
  return readFileSync(join(root, rel), "utf8");
}

test("the light inventory test holds no row table and reads the light lock fallible", () => {
  const text = repoText("packages/core/tests/integration-wasm/wasm-export-inventory.test.ts");
  for (const gone of [
    "ExportRow",
    "infallible(",
    "result()",
    "known-panic",
    "PLACEHOLDER_WHY",
    "requireReason",
  ]) {
    assert.equal(text.includes(gone), false, `${gone} is still in the light inventory test`);
  }
  assert.equal(text.includes("light.lock.json"), true, "light.lock.json is not read");
  assert.equal(text.includes("fallible"), true, "fallible is not read");
});

test("the core test tsconfig no longer excludes the light inventory test", () => {
  const text = repoText("packages/core/tsconfig.test.json");
  assert.equal(
    text.includes("wasm-export-inventory.test.ts"),
    false,
    "tsconfig.test.json still names wasm-export-inventory.test.ts",
  );
});
