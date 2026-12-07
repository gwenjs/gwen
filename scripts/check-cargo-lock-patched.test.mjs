import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Lowest serde_json that carries the fix for RUSTSEC-2026-0649 and RUSTSEC-2026-0650. */
const MIN = "1.0.157";

/**
 * @param {string} lock
 * @param {string} name
 * @returns {string[]}
 */
function lockedVersions(lock, name) {
  const found = [];
  const re = new RegExp(
    `\\[\\[package\\]\\]\\nname = "${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\nversion = "([^"]+)"`,
    "g",
  );
  for (const match of lock.matchAll(re)) {
    const version = match[1];
    if (version) found.push(version);
  }
  return found;
}

/**
 * @param {string} version
 * @param {string} min
 * @returns {boolean}
 */
function atLeast(version, min) {
  const a = version.split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

test("the cargo lockfile resolves serde_json at 1.0.157 or higher", () => {
  const lock = readFileSync(join(root, "Cargo.lock"), "utf8");
  const versions = lockedVersions(lock, "serde_json");
  assert.ok(versions.length > 0, "serde_json is locked");
  const stale = versions.filter((version) => atLeast(version, MIN) === false);
  assert.deepEqual(stale, [], "serde_json below 1.0.157");
});
