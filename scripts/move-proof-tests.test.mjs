import assert from "node:assert/strict";
import test from "node:test";
import { addFile, deleteFile, move } from "./move-proof-fixtures.mjs";
import { formatMoveSummary, moveProof } from "./move-proof.mjs";

// A rename entry with one hunk: the import line is rewritten, `const z` is
// relocated, so the hunk holds one exact twin and one masked import.
function renameWithHunk(oldFile, newFile) {
  return [
    `diff --git a/${oldFile} b/${newFile}`,
    "similarity index 60%",
    `rename from ${oldFile}`,
    `rename to ${newFile}`,
    `--- a/${oldFile}`,
    `+++ b/${newFile}`,
    "@@ -1,3 +1,3 @@",
    '-import { x } from "./old";',
    '+import { x } from "./new";',
    "+export const z = 2;",
    " export const k = 1;",
    "-export const z = 2;",
  ].join("\n");
}

const OLD_LINES = [
  'import { x } from "./old-x";',
  'import { y as z } from "./old-y";',
  'import type { T } from "./old-t";',
  'import * as ns from "./old-ns";',
  'import "./old-side";',
  'export { q } from "./old-q";',
  'export * from "./old-star";',
  'const lazy = () => import("./old-lazy");',
  "import {",
  "  m1,",
  "  m2,",
  '} from "./old-multi";',
  "export function f() { return x + z; }",
  "export const k = 1;",
];
const NEW_LINES = OLD_LINES.map((line) => line.replaceAll("old-", "new-"));
const OLD_TEST = [
  'import { x } from "./old-x";',
  'import "./old-side";',
  "import {",
  "  m1,",
  '} from "./old-multi";',
  'it("a", () => { expect(x).toBe(1); });',
  'it("b", () => { expect(x).toBe(2); });',
];
const NEW_TEST = OLD_TEST.map((line) => line.replaceAll("old-", "new-"));
const counts = (p) => [p.pass, p.moved, p.glue, p.edited];
const entry = (file, moved, failures = []) => ({ file, moved, failures });
const fail = (file, line, text, reason, side = "added") => ({ file, side, line, text, reason });
const RUST_OLD = ["use crate::old::{A, B};", "pub use old::thing;", "pub fn f() -> u8 { 1 }"];
const RUST_NEW = ["use crate::next::{A, B};", "pub use next::thing;", "pub fn f() -> u8 { 1 }"];

test("case 4 rewritten imports pass", () => {
  // Production: 5 exact twins, 9 masked lines.
  const prod = moveProof(move("src/a.ts", OLD_LINES, "src/b.ts", NEW_LINES));
  assert.deepEqual([...counts(prod), prod.failures], [true, 5, 9, 0, []]);
  const rust = moveProof(move("src/a.rs", RUST_OLD, "src/b.rs", RUST_NEW));
  assert.deepEqual([...counts(rust), rust.failures], [true, 1, 2, 0, []]);
  assert.deepEqual(counts(moveProof(renameWithHunk("src/a.ts", "src/b.ts"))), [true, 1, 1, 0]);
  // Test class: only `tests[].moved` sees it, 4 exact twins, the masked lines are not counted.
  const tests = moveProof(move("src/a.test.ts", OLD_TEST, "src/b.test.ts", NEW_TEST));
  assert.deepEqual(tests.tests, [entry("src/a.test.ts", 0), entry("src/b.test.ts", 4)]);
  assert.deepEqual(counts(tests), [true, 0, 0, 0]);
  const renamedTest = moveProof(renameWithHunk("src/a.test.ts", "src/b.test.ts"));
  assert.deepEqual(renamedTest.tests, [entry("src/b.test.ts", 1)]);
});

test("case 4 empty, two files, second call", () => {
  assert.deepEqual(moveProof("").tests, []);
  assert.equal(moveProof("").pass, true);
  const diff = [
    move("src/a.test.ts", OLD_TEST, "src/b.test.ts", NEW_TEST),
    move("src/c.test.ts", OLD_TEST, "src/d.test.ts", NEW_TEST),
    move("src/a.ts", OLD_LINES, "src/b.ts", NEW_LINES),
    move("src/c.ts", OLD_LINES, "src/d.ts", NEW_LINES),
  ].join("\n");
  const first = moveProof(diff);
  assert.deepEqual(counts(first), [true, 10, 18, 0]);
  assert.deepEqual(first.tests.map((e) => [e.file, e.moved]), [
    ["src/a.test.ts", 0],
    ["src/b.test.ts", 4],
    ["src/c.test.ts", 0],
    ["src/d.test.ts", 4],
  ]);
  assert.deepEqual(moveProof(diff), first);
});

const K = "export const k = 1;";
const M = "export const m = 2;";

test("case 4 changed alias fails once", () => {
  const oldLines = [K, 'import { a as b } from "./old";', M];
  const newLines = [K, 'import { a as c } from "./new";', M];
  const text = 'import { a as c } from "./new";';
  const prod = moveProof(move("src/a.ts", oldLines, "src/b.ts", newLines));
  assert.deepEqual(prod.failures, [fail("src/b.ts", 2, text, "different-symbol")]);
  assert.equal(formatMoveSummary(prod), `moved 2 glue 0 edited 1\nsrc/b.ts added 2 different-symbol ${text}`);
  const tests = moveProof(move("src/a.test.ts", oldLines, "src/b.test.ts", newLines));
  assert.deepEqual(tests.tests, [
    entry("src/a.test.ts", 0),
    entry("src/b.test.ts", 2, [fail("src/b.test.ts", 2, text, "different-symbol")]),
  ]);
});

test("case 4 pairs a removed import once", () => {
  const imp = 'import { a } from "./new";';
  const oldLines = [K, 'import { a } from "./old";', M];
  const newLines = [K, imp, imp, M];
  const prod = moveProof(move("src/a.ts", oldLines, "src/b.ts", newLines));
  assert.deepEqual(prod.failures, [fail("src/b.ts", 3, imp, "changed")]);
  const tests = moveProof(move("src/a.test.ts", oldLines, "src/b.test.ts", newLines));
  assert.deepEqual(tests.tests, [
    entry("src/a.test.ts", 0),
    entry("src/b.test.ts", 2, [fail("src/b.test.ts", 3, imp, "changed")]),
  ]);
});

test("test files are judged into tests", () => {
  const p = ["export const p = 1;"];
  const t = ["expect(p).toBe(1);"];
  const shared = ["const shared = 1;"];
  const diff = [
    move("src/a.ts", p, "src/b.ts", p),
    move("src/a.test.ts", t, "src/b.test.ts", t),
    deleteFile("src/only.test.ts", shared),
    addFile("src/new.ts", shared),
  ].join("\n");
  const result = moveProof(diff);
  assert.deepEqual(counts(result), [false, 1, 0, 1]);
  assert.deepEqual(result.failures, [fail("src/new.ts", 1, shared[0], "changed")]);
  assert.deepEqual(result.tests, [
    entry("src/a.test.ts", 0),
    entry("src/b.test.ts", 1),
    entry("src/only.test.ts", 0, [fail("src/only.test.ts", 1, shared[0], "changed", "removed")]),
  ]);
});
