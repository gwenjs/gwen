// The three readers of the wasm interface read the locks in `scripts/wasm-interface/`, not the
// hand-typed list. These rows are source-text scans: they pin the wiring, the readers' own tests
// pin the behaviour. Nothing here needs a build.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const HAND_LIST = "packages/core/tests/integration-wasm/wasm-export-signatures.ts";
const THIS_FILE = "scripts/wasm-interface-readers.test.mjs";
const NAME = "wasm-export-signatures";
const CORE_TEST = "packages/core/tests/integration-wasm/wasm-export-signature.test.ts";
const DOC_CHECK_2D = "packages/docs-check/tests/wasm-bridge-physics2d-exports.test.ts";
const DOC_CHECK_3D = "packages/docs-check/tests/wasm-bridge-physics3d-exports.test.ts";
const HAND_COMPARISONS = [
  "packages/docs-check/tests/wasm-bridge-physics2d-exports.test.ts",
  "packages/docs-check/tests/wasm-bridge-physics3d-exports.test.ts",
];

function source(file) {
  return readFileSync(join(repoRoot, file), "utf8");
}

/** Tracked files of `packages/` and `scripts/` whose text names the hand list, minus `skip`. */
function filesNamingTheHandList(skip) {
  const tracked = execFileSync("git", ["ls-files", "-z", "packages", "scripts"], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter((file) => file !== "");
  return tracked.filter((file) => {
    if (skip.includes(file)) return false;
    if (lstatSync(join(repoRoot, file)).isSymbolicLink()) return false;
    return source(file).includes(NAME);
  });
}

/**
 * The needles that the COMMITTED text of `file` lacks. It is read with `git show HEAD:<file>`, not
 * from the working tree: verify-red copies every changed test file onto the base, and the base
 * HEAD still holds the old readers.
 */
function missing(file, needles) {
  const text = execFileSync("git", ["show", `HEAD:${file}`], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return needles.filter((needle) => !text.includes(needle));
}

test("the hand-typed signature list is absent from the repository", () => {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", HAND_LIST], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\0")
    .filter((file) => file !== "");
  assert.deepEqual(tracked, [], "git ls-files still lists the hand list");
  assert.equal(existsSync(join(repoRoot, HAND_LIST)), false, "the hand list is still on disk");
});

test("no tracked file but the hand list names the hand-typed signature list", () => {
  assert.ok(
    filesNamingTheHandList([HAND_LIST]).includes(THIS_FILE),
    "the scan without the test file exclusion finds this file",
  );
  assert.deepEqual(filesNamingTheHandList([HAND_LIST, THIS_FILE]), []);
});

test("the hand comparison tests of the physics bridges are absent", () => {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", ...HAND_COMPARISONS], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\0")
    .filter((file) => file !== "");
  assert.deepEqual(tracked, [], "git ls-files still lists a hand comparison test");
  for (const file of HAND_COMPARISONS) {
    assert.equal(existsSync(join(repoRoot, file)), false, `${file} is still on disk`);
  }
});

test("the signature test reads the three locks and their js, wasm and dts", () => {
  assert.deepEqual(
    missing(CORE_TEST, [
      "readLock(",
      "scripts/wasm-interface",
      ".lock.json",
      "lock.js",
      "lock.wasm",
      "lock.dts",
      '"light"',
      '"physics2d"',
      '"physics3d"',
    ]),
    [],
  );
});

test("the physics2d doc check reads the light and physics2d locks and their dts", () => {
  assert.deepEqual(
    missing(DOC_CHECK_2D, [
      "readLock(",
      "scripts/wasm-interface",
      ".lock.json",
      "lock.dts",
      '"light"',
      '"physics2d"',
    ]),
    [],
  );
});

test("the physics3d doc check reads the light and physics3d locks and their dts", () => {
  assert.deepEqual(
    missing(DOC_CHECK_3D, [
      "readLock(",
      "scripts/wasm-interface",
      ".lock.json",
      "lock.dts",
      '"light"',
      '"physics3d"',
    ]),
    [],
  );
});
