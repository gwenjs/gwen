import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as hygiene from "./check-diff-hygiene.mjs";
const unwrap = [".unwrap", "("].join("");
const lintDisable = ["lint", "disable"].join("-");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function deleteFile(file, lines) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    "+++ /dev/null",
    `@@ -1,${lines.length} +0,0 @@`,
    ...lines.map((line) => `-${line}`),
  ].join("\n");
}
function addFile(file, lines, start = 1) {
  return [
    `diff --git a/${file} b/${file}`,
    "--- /dev/null",
    `+++ b/${file}`,
    `@@ -0,0 +${start},${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join("\n");
}
function move(oldFile, oldLines, newFile, newLines, newStart = 1) {
  return `${deleteFile(oldFile, oldLines)}\n${addFile(newFile, newLines, newStart)}`;
}
function replace(file, removed, added) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${removed.length} +1,${added.length} @@`,
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ].join("\n");
}
function rustFn(literal) {
  return ["fn f() {", `    let x = item${unwrap});`, `    let n = ${literal};`, "}"];
}
function proof(diff) {
  return hygiene.moveProof?.(diff);
}
test("a moved unwrap fn passes", () => {
  const diff = move("src/a.rs", rustFn("1"), "src/b.rs", rustFn("1"));
  const result = proof(diff);
  assert.equal(result?.pass, true);
  assert.equal(hygiene.findDiffViolations(diff).length, 0);
});
test("a moved linter comment passes", () => {
  const line = `// eslint-${lintDisable}-next-line no-console`;
  const diff = move("src/a.ts", [line], "src/b.ts", [line]);
  const result = proof(diff);
  assert.equal(result?.pass, true);
  assert.equal(hygiene.findDiffViolations(diff).length, 0);
});
test("empty diff passes", () => {
  const empty = proof("");
  assert.equal(empty?.pass, true);
  assert.equal(empty?.moved, 0);
  assert.equal(empty?.glue, 0);
  assert.equal(empty?.edited, 0);
});
test("one changed literal fails as changed", () => {
  const diff = move("src/a.rs", rustFn("1"), "src/b.rs", rustFn("2"));
  const result = proof(diff);
  assert.equal(result?.pass, false);
  assert.equal(result?.failures?.length, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
  assert.equal(result?.failures?.[0]?.side, "added");
  assert.match(result?.failures?.[0]?.text ?? "", /let n = 2/);
  assert.equal(
    hygiene.findDiffViolations(diff).some((hit) => hit.rule === "unwrap"),
    true,
  );
});
test("string whitespace fails as changed", () => {
  const oldLines = ["fn f() {", "    let s = 'a b';", "}"];
  const newLines = ["fn f() {", "    let s = 'a  b';", "}"];
  const result = proof(move("src/a.rs", oldLines, "src/b.rs", newLines));
  assert.equal(result?.pass, false);
  assert.equal(result?.failures?.length, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
  assert.equal(result?.failures?.[0]?.side, "added");
});
test("each removed line is matched once", () => {
  const oldLines = ["fn a() {", "    let n = 1;", "}", "fn b() {", "    let n = 3;", "}"];
  const newLines = ["fn a() {", "    let n = 2;", "}", "fn b() {", "    let n = 3;", "}"];
  const result = proof(move("src/a.rs", oldLines, "src/b.rs", newLines));
  assert.equal(result?.failures?.length, 1);
  assert.equal(result?.failures?.[0]?.side, "added");
  assert.match(result?.failures?.[0]?.text ?? "", /let n = 2/);
});
test("different callee is different-symbol", () => {
  const result = proof(
    move("src/a.rs", ["fn f() {", "    x.f();", "}"], "src/b.rs", ["fn f() {", "    y.f();", "}"]),
  );
  assert.equal(result?.pass, false);
  assert.equal(result?.failures?.length, 1);
  assert.equal(result?.failures?.[0]?.reason, "different-symbol");
  assert.equal(result?.failures?.[0]?.side, "added");
});
test("unknown import is changed", () => {
  const diff = move("src/a.ts", ["function f() { return 1; }"], "src/b.ts", [
    'import { z } from "./z";',
    "function f() { return 1; }",
  ]);
  const result = proof(diff);
  assert.equal(result?.pass, false);
  assert.equal(result?.failures?.length, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
  assert.match(result?.failures?.[0]?.text ?? "", /import \{ z \}/);
});
test("counts match the fixture", () => {
  const diff = move("src/a.rs", rustFn("1"), "src/b.rs", [...rustFn("1"), "let w = 1;"]);
  const result = proof(diff);
  const again = proof(diff);
  assert.equal(result?.moved, 4);
  assert.equal(result?.glue, 0);
  assert.equal(result?.edited, 1);
  assert.equal(result?.pass, false);
  assert.deepEqual(again, result);
});
test("a visibility change is changed", () => {
  const result = proof(replace("src/a.rs", ["fn f() {}"], ["pub fn f() {}"]));
  assert.equal(result?.moved, 0);
  assert.equal(result?.glue, 0);
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
});
test("docs name the move proof", () => {
  const script = readFileSync(path.join(root, "scripts/check-diff-hygiene.mjs"), "utf8");
  const header = script.slice(0, script.indexOf("*/"));
  const claude = readFileSync(path.join(root, "CLAUDE.md"), "utf8");
  const ruleStart = claude.indexOf("\n3. No new double cast");
  const ruleEnd = claude.indexOf("\n4. ", ruleStart);
  const rule3 = claude.slice(ruleStart, ruleEnd);
  assert.match(header, /move proof/);
  assert.match(rule3, /move proof/);
  const cite = /[A-Za-z0-9_./-]+\.[A-Za-z0-9]+:\d+/;
  assert.equal(cite.test(header), false);
  assert.equal(cite.test(rule3), false);
});
test("an in-place edit is one failure", () => {
  const diff = [
    "diff --git a/src/a.rs b/src/a.rs",
    "--- a/src/a.rs",
    "+++ b/src/a.rs",
    "@@ -1,3 +1,3 @@",
    " fn f() {",
    "-    let n = 1;",
    "+    let n = 2;",
    " }",
  ].join("\n");
  const result = proof(diff);
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures[0]?.side, "added");
  assert.equal(result?.failures[0]?.reason, "changed");
});
test("three changed lines pair in order", () => {
  const oldLines = ["fn f() {", "    let a = x.f();", "    let b = 1;", "    let c = 1;", "}"];
  const newLines = ["fn f() {", "    let a = y.f();", "    let b = 2;", "    let c = 3;", "}"];
  const diff = [
    "diff --git a/src/a.rs b/src/a.rs",
    "--- a/src/a.rs",
    "+++ b/src/a.rs",
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.map((line) => `-${line}`),
    ...newLines.map((line) => `+${line}`),
  ].join("\n");
  const result = proof(diff);
  assert.equal(result?.edited, 3);
  assert.equal(result?.failures[0]?.reason, "different-symbol");
  assert.equal(result?.failures.filter((failure) => failure.side === "removed").length, 0);
});
test("a same-file move stays in the scan", () => {
  const body = rustFn("1");
  const diff = [
    "diff --git a/src/a.rs b/src/a.rs",
    "--- a/src/a.rs",
    "+++ b/src/a.rs",
    `@@ -1,${body.length + 1} +1,${body.length + 1} @@`,
    ...body.map((line) => `-${line}`),
    " fn g() {}",
    ...body.map((line) => `+${line}`),
  ].join("\n");
  const result = proof(diff);
  assert.equal(result?.pass, true);
  assert.equal(result?.moved, body.length);
  assert.deepEqual(result?.exempt, []);
  assert.equal(
    hygiene.findDiffViolations(diff).some((hit) => hit.rule === "unwrap"),
    true,
  );
  const header = readFileSync(new URL("./check-diff-hygiene.mjs", import.meta.url), "utf8").slice(
    0,
    1200,
  );
  assert.match(header, /same-file match stays in the scan/);
});
test("a test title is not a lint bypass", () => {
  assert.equal(typeof hygiene.moveProof, "function");
  const title = ['test("a moved lint-', 'disable passes", () => {'].join("");
  const titled = [
    "diff --git a/scripts/move-proof.test.mjs b/scripts/move-proof.test.mjs",
    "--- /dev/null",
    "+++ b/scripts/move-proof.test.mjs",
    "@@ -0,0 +1,1 @@",
    "+" + title,
  ].join("\n");
  assert.equal(
    hygiene.findDiffViolations(titled).some((hit) => hit.rule === lintDisable),
    true,
  );
});
test("three changed lines pair across files", () => {
  const oldLines = ["fn f() {", "    let a = x.f();", "    let b = 1;", "    let c = 1;", "}"];
  const newLines = ["fn f() {", "    let a = y.f();", "    let b = 2;", "    let c = 3;", "}"];
  const result = proof(move("src/a.rs", oldLines, "src/b.rs", newLines));
  const added = result?.failures.filter((failure) => failure.side === "added");
  assert.equal(result?.edited, 3);
  assert.equal(added?.length, 3);
  assert.equal(added?.[0]?.reason, "different-symbol");
});
test("a path-only import change is glue", () => {
  const diff = move(
    "src/a.ts",
    ['import { x } from "./old";', "function f() { return x; }"],
    "src/b.ts",
    ['import { x } from "./new";', "function f() { return x; }"],
  );
  const result = proof(diff);
  assert.equal(result?.moved, 1);
  assert.equal(result?.glue, 1);
  assert.equal(result?.edited, 0);
  assert.equal(result?.pass, true);
});
test("a mod declaration counts only for an added file", () => {
  const diff = [addFile("src/a.rs", ["mod b;", "mod c;"]), addFile("src/a/b.rs", [])].join("\n");
  const result = proof(diff);
  assert.equal(result?.glue, 1);
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
  assert.match(result?.failures?.[0]?.text ?? "", /mod c;/);
});
test("a re-export counts only for a moved name", () => {
  const diff = [
    replace("src/a.rs", ["fn f() {}"], ["pub use b::f;", "pub use b::g;"]),
    addFile("src/a/b.rs", ["fn f() {}"]),
  ].join("\n");
  const result = proof(diff);
  assert.equal(result?.glue, 1);
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
  assert.match(result?.failures?.[0]?.text ?? "", /pub use b::g/);
  const wrong = [
    replace("src/a.rs", ["fn f() {}"], ["pub use other::f;"]),
    addFile("src/a/b.rs", ["fn f() {}"]),
  ].join("\n");
  const missed = proof(wrong);
  assert.equal(missed?.glue, 0);
  assert.equal(missed?.edited, 1);
  assert.equal(missed?.failures?.[0]?.reason, "changed");
  assert.match(missed?.failures?.[0]?.text ?? "", /pub use other::f/);
});
test("a side-effect import beside glue is the only failure", () => {
  const diff = move(
    "src/a.ts",
    ['import { x } from "./old";', "function f() { return x; }"],
    "src/b.ts",
    ['import { x } from "./new";', 'import "./side";', "function f() { return x; }"],
  );
  const result = proof(diff);
  assert.equal(result?.glue, 1);
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
  assert.match(result?.failures?.[0]?.text ?? "", /import "\.\/side"/);
});
test("pub over pub(super) is visibility-widened", () => {
  const result = proof(move("src/a.rs", ["fn f() {}"], "src/a/b.rs", ["pub fn f() {}"]));
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures?.[0]?.reason, "visibility-widened");
});
test("pub(super) into a child module passes", () => {
  const line = `fn f() { item${unwrap}); }`;
  const next = `pub(super) fn f() { item${unwrap}); }`;
  const diff = move("src/a.rs", [line], "src/a/b.rs", [next]);
  const result = proof(diff);
  assert.equal(result?.moved, 1);
  assert.equal(result?.edited, 0);
  assert.equal(result?.pass, true);
  assert.equal(
    hygiene.findDiffViolations(diff).some((hit) => hit.rule === "unwrap"),
    false,
  );
});
test("export with an import from the former file passes", () => {
  const line = `function f() { return item${unwrap}); }`;
  const next = `export function f() { return item${unwrap}); }`;
  const diff = [
    replace("src/a.ts", [line], ['import { f } from "./b";']),
    addFile("src/b.ts", [next]),
  ].join("\n");
  const result = proof(diff);
  assert.equal(result?.moved, 1);
  assert.equal(result?.glue, 1);
  assert.equal(result?.edited, 0);
  assert.equal(result?.pass, true);
  assert.equal(
    hygiene.findDiffViolations(diff).some((hit) => hit.rule === "unwrap"),
    false,
  );
});
test("a narrower visibility passes", () => {
  const line = `pub fn f() { item${unwrap}); }`;
  const next = `pub(super) fn f() { item${unwrap}); }`;
  const diff = move("src/a.rs", [line], "src/a/b.rs", [next]);
  const result = proof(diff);
  assert.equal(result?.moved, 1);
  assert.equal(result?.edited, 0);
  assert.equal(result?.pass, true);
  assert.equal(
    hygiene.findDiffViolations(diff).some((hit) => hit.rule === "unwrap"),
    false,
  );
  const dropped = proof(
    move("src/a.ts", ["export function f() { return 1; }"], "src/b.ts", [
      "function f() { return 1; }",
    ]),
  );
  assert.equal(dropped?.moved, 1);
  assert.equal(dropped?.edited, 0);
  assert.equal(dropped?.pass, true);
});
test("export with no import from the former file is visibility-widened", () => {
  const result = proof(
    move("src/a.ts", ["function f() { return 1; }"], "src/b.ts", [
      "export function f() { return 1; }",
    ]),
  );
  assert.equal(result?.glue, 0);
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures?.[0]?.reason, "visibility-widened");
});
test("pub(super) into a sibling passes", () => {
  const result = proof(move("src/a.rs", ["fn f() {}"], "src/b.rs", ["pub(super) fn f() {}"]));
  assert.equal(result?.moved, 1);
  assert.equal(result?.edited, 0);
  assert.equal(result?.pass, true);
});
test("pub(crate) into a sibling is visibility-widened", () => {
  const result = proof(move("src/a.rs", ["fn f() {}"], "src/b.rs", ["pub(crate) fn f() {}"]));
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures?.[0]?.reason, "visibility-widened");
});
test("a same-file import swap with no move is changed", () => {
  const swapped = proof(
    replace("src/c.ts", ['import { x } from "./safe";'], ['import { x } from "./other";']),
  );
  assert.equal(swapped?.glue, 0);
  assert.equal(swapped?.edited, 1);
  assert.equal(swapped?.pass, false);
  assert.deepEqual(swapped?.failures, [
    {
      file: "src/c.ts",
      side: "added",
      line: 1,
      text: 'import { x } from "./other";',
      reason: "changed",
    },
  ]);
  assert.equal(
    hygiene.formatMoveSummary?.(swapped),
    'moved 0 glue 0 edited 1\nsrc/c.ts added 1 changed import { x } from "./other";',
  );
  const linked = proof(
    move(
      "src/a.ts",
      ['import { x } from "./old";', "function f() { return x; }"],
      "src/b.ts",
      ['import { x } from "./new";', "function f() { return x; }"],
    ),
  );
  assert.equal(linked?.glue, 1);
  assert.equal(linked?.edited, 0);
  assert.equal(linked?.pass, true);
});
test("pub(crate) into a child is visibility-widened", () => {
  const result = proof(move("src/a.rs", ["fn f() {}"], "src/a/b.rs", ["pub(crate) fn f() {}"]));
  assert.equal(result?.edited, 1);
  assert.equal(result?.failures?.[0]?.reason, "visibility-widened");
});
test("isProductionPath splits docs and tests from source", () => {
  assert.equal(hygiene.isProductionPath?.("src/a.rs"), true);
  assert.equal(hygiene.isProductionPath?.("packages/app/src/app.ts"), true);
  assert.equal(hygiene.isProductionPath?.("readme.md"), false);
  assert.equal(hygiene.isProductionPath?.("docs/a.rs"), false);
  assert.equal(hygiene.isProductionPath?.("src/a.test.ts"), false);
  assert.equal(hygiene.isProductionPath?.("src/a.spec.js"), false);
  assert.equal(hygiene.isProductionPath?.("src/a.pw.ts"), false);
  assert.equal(hygiene.isProductionPath?.("src/a_test.rs"), false);
  assert.equal(hygiene.isProductionPath?.("src/a.test.rs"), false);
  assert.equal(hygiene.isProductionPath?.("crates/gwen-core/tests/foo.rs"), false);
});
test("a test file and a markdown file give zero counts", () => {
  const diff = [
    addFile("src/a.test.ts", ["export const n = 2;"]),
    addFile("docs/a.md", ["# note"]),
  ].join("\n");
  const result = proof(diff);
  assert.equal(result?.moved, 0);
  assert.equal(result?.glue, 0);
  assert.equal(result?.edited, 0);
});
