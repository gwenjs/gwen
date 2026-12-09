import assert from "node:assert/strict";
import test from "node:test";
import { formatMoveSummary, moveProof } from "./move-proof.mjs";

function deleteFile(file, lines) {
  return [
    `diff --git a/${file} b/${file}`,
    "deleted file mode 100644",
    `--- a/${file}`,
    "+++ /dev/null",
    `@@ -1,${lines.length} +0,0 @@`,
    ...lines.map((line) => `-${line}`),
  ].join("\n");
}
function addFile(file, lines) {
  return [
    `diff --git a/${file} b/${file}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join("\n");
}
function move(oldFile, oldLines, newFile, newLines) {
  return `${deleteFile(oldFile, oldLines)}\n${addFile(newFile, newLines)}`;
}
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
const RUST_OLD = ["use crate::old::{A, B};", "pub use old::thing;", "pub fn f() -> u8 { 1 }"];
const RUST_NEW = ["use crate::next::{A, B};", "pub use next::thing;", "pub fn f() -> u8 { 1 }"];

test("case 4 rewritten imports pass", () => {
  // Production: 5 exact twins, 9 masked lines.
  const prod = moveProof(move("src/a.ts", OLD_LINES, "src/b.ts", NEW_LINES));
  assert.deepEqual(
    {
      pass: prod.pass,
      moved: prod.moved,
      glue: prod.glue,
      edited: prod.edited,
      failures: prod.failures,
    },
    { pass: true, moved: 5, glue: 9, edited: 0, failures: [] },
  );
  const rust = moveProof(move("src/a.rs", RUST_OLD, "src/b.rs", RUST_NEW));
  assert.deepEqual(
    {
      pass: rust.pass,
      moved: rust.moved,
      glue: rust.glue,
      edited: rust.edited,
      failures: rust.failures,
    },
    { pass: true, moved: 1, glue: 2, edited: 0, failures: [] },
  );
  const renamed = moveProof(renameWithHunk("src/a.ts", "src/b.ts"));
  assert.deepEqual(
    { pass: renamed.pass, moved: renamed.moved, glue: renamed.glue, edited: renamed.edited },
    { pass: true, moved: 1, glue: 1, edited: 0 },
  );
  // Test class: only `tests[].moved` sees it, 4 exact twins, the masked lines are not counted.
  const tests = moveProof(move("src/a.test.ts", OLD_TEST, "src/b.test.ts", NEW_TEST));
  assert.deepEqual(tests.tests, [
    { file: "src/a.test.ts", moved: 0, failures: [] },
    { file: "src/b.test.ts", moved: 4, failures: [] },
  ]);
  assert.deepEqual(
    { pass: tests.pass, moved: tests.moved, glue: tests.glue, edited: tests.edited },
    { pass: true, moved: 0, glue: 0, edited: 0 },
  );
  const renamedTest = moveProof(renameWithHunk("src/a.test.ts", "src/b.test.ts"));
  assert.deepEqual(renamedTest.tests, [{ file: "src/b.test.ts", moved: 1, failures: [] }]);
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
  assert.equal(first.pass, true);
  assert.equal(first.moved, 10);
  assert.equal(first.glue, 18);
  assert.deepEqual(first.tests, [
    { file: "src/a.test.ts", moved: 0, failures: [] },
    { file: "src/b.test.ts", moved: 4, failures: [] },
    { file: "src/c.test.ts", moved: 0, failures: [] },
    { file: "src/d.test.ts", moved: 4, failures: [] },
  ]);
  assert.deepEqual(moveProof(diff), first);
});

test("case 4 changed alias fails once", () => {
  const oldLines = [
    "export const k = 1;",
    'import { a as b } from "./old";',
    "export const m = 2;",
  ];
  const newLines = [
    "export const k = 1;",
    'import { a as c } from "./new";',
    "export const m = 2;",
  ];
  const failure = {
    file: "src/b.ts",
    side: "added",
    line: 2,
    text: 'import { a as c } from "./new";',
    reason: "different-symbol",
  };
  const prod = moveProof(move("src/a.ts", oldLines, "src/b.ts", newLines));
  assert.deepEqual(prod.failures, [failure]);
  assert.equal(prod.edited, 1);
  assert.equal(
    formatMoveSummary(prod),
    `moved 2 glue 0 edited 1\nsrc/b.ts added 2 different-symbol ${failure.text}`,
  );
  const tests = moveProof(move("src/a.test.ts", oldLines, "src/b.test.ts", newLines));
  assert.deepEqual(tests.tests, [
    { file: "src/a.test.ts", moved: 0, failures: [] },
    { file: "src/b.test.ts", moved: 2, failures: [{ ...failure, file: "src/b.test.ts" }] },
  ]);
});

test("case 4 pairs a removed import once", () => {
  const oldLines = ["export const k = 1;", 'import { a } from "./old";', "export const m = 2;"];
  const newLines = [
    "export const k = 1;",
    'import { a } from "./new";',
    'import { a } from "./new";',
    "export const m = 2;",
  ];
  const failure = {
    side: "added",
    line: 3,
    text: 'import { a } from "./new";',
    reason: "changed",
  };
  const prod = moveProof(move("src/a.ts", oldLines, "src/b.ts", newLines));
  assert.deepEqual(prod.failures, [{ ...failure, file: "src/b.ts" }]);
  const tests = moveProof(move("src/a.test.ts", oldLines, "src/b.test.ts", newLines));
  assert.deepEqual(tests.tests, [
    { file: "src/a.test.ts", moved: 0, failures: [] },
    { file: "src/b.test.ts", moved: 2, failures: [{ ...failure, file: "src/b.test.ts" }] },
  ]);
});

test("test files are judged into tests", () => {
  const diff = [
    move("src/a.ts", ["export const p = 1;"], "src/b.ts", ["export const p = 1;"]),
    move("src/a.test.ts", ["expect(p).toBe(1);"], "src/b.test.ts", ["expect(p).toBe(1);"]),
    deleteFile("src/only.test.ts", ["const shared = 1;"]),
    addFile("src/new.ts", ["const shared = 1;"]),
  ].join("\n");
  const result = moveProof(diff);
  assert.equal(result.pass, false);
  assert.equal(result.moved, 1);
  assert.equal(result.edited, 1);
  assert.deepEqual(result.failures, [
    { file: "src/new.ts", side: "added", line: 1, text: "const shared = 1;", reason: "changed" },
  ]);
  assert.deepEqual(result.tests, [
    { file: "src/a.test.ts", moved: 0, failures: [] },
    { file: "src/b.test.ts", moved: 1, failures: [] },
    {
      file: "src/only.test.ts",
      moved: 0,
      failures: [
        {
          file: "src/only.test.ts",
          side: "removed",
          line: 1,
          text: "const shared = 1;",
          reason: "changed",
        },
      ],
    },
  ]);
});
