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

test("the core test tsconfig no longer excludes the light inventory test", () => {
  const text = repoText("packages/core/tsconfig.test.json");
  assert.equal(
    text.includes("wasm-export-inventory.test.ts"),
    false,
    "tsconfig.test.json still names wasm-export-inventory.test.ts",
  );
});
