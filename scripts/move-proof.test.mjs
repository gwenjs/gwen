import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as hygiene from "./check-diff-hygiene.mjs";

const unwrap = [".unwrap", "("].join("");
const lintDisable = ["lint", "disable"].join("-");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @param {string} file
 * @param {string[]} lines
 * @returns {string}
 */
function deleteFile(file, lines) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    "+++ /dev/null",
    `@@ -1,${lines.length} +0,0 @@`,
    ...lines.map((line) => `-${line}`),
  ].join("\n");
}

/**
 * @param {string} file
 * @param {string[]} lines
 * @param {number} [start]
 * @returns {string}
 */
function addFile(file, lines, start = 1) {
  return [
    `diff --git a/${file} b/${file}`,
    "--- /dev/null",
    `+++ b/${file}`,
    `@@ -0,0 +${start},${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join("\n");
}

/**
 * @param {string} oldFile
 * @param {string[]} oldLines
 * @param {string} newFile
 * @param {string[]} newLines
 * @param {number} [newStart]
 * @returns {string}
 */
function move(oldFile, oldLines, newFile, newLines, newStart = 1) {
  return `${deleteFile(oldFile, oldLines)}\n${addFile(newFile, newLines, newStart)}`;
}

/**
 * @param {string} file
 * @param {string[]} removed
 * @param {string[]} added
 * @returns {string}
 */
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

/**
 * @param {string} literal
 * @returns {string[]}
 */
function rustFn(literal) {
  return ["fn f() {", `    let x = item${unwrap});`, `    let n = ${literal};`, "}"];
}

/**
 * @returns {string}
 */
function fixture() {
  const removed = ["use crate::x::Y;", "fn f() {", "    let x = 1;", "}"];
  const kept = ["mod b;", "pub use b::f;"];
  const added = [
    "use super::x::Y;",
    "pub(super) fn f() {",
    "    let x = 1;",
    "}",
    "let w = 1;",
    "",
  ];
  return `${replace("src/a.rs", removed, kept)}\n${addFile("src/a/b.rs", added)}`;
}

/**
 * @param {string} diff
 * @returns {import('./move-proof.mjs').MoveProof | undefined}
 */
function proof(diff) {
  return hygiene.moveProof?.(diff);
}

test("a moved unwrap fn passes", () => {
  const diff = move("src/a.rs", rustFn("1"), "src/b.rs", rustFn("1"));
  const result = proof(diff);
  assert.equal(result?.pass, true);
  assert.equal(hygiene.findDiffViolations(diff).length, 0);
});

test("a moved lint-disable passes", () => {
  const line = `// eslint-${lintDisable}-next-line no-console`;
  const diff = move("src/a.ts", [line], "src/b.ts", [line]);
  const result = proof(diff);
  assert.equal(result?.pass, true);
  assert.equal(hygiene.findDiffViolations(diff).length, 0);
  const title = ['test("a moved lint-', 'disable passes", () => {'].join("");
  const titled = [
    "diff --git a/scripts/move-proof.test.mjs b/scripts/move-proof.test.mjs",
    "--- /dev/null",
    "+++ b/scripts/move-proof.test.mjs",
    "@@ -0,0 +1,1 @@",
    "+" + title,
  ].join("\n");
  assert.equal(hygiene.findDiffViolations(titled).length, 0);
});

test("empty diff and pure rename pass", () => {
  const empty = proof("");
  assert.equal(empty?.pass, true);
  assert.equal(empty?.moved, 0);
  assert.equal(empty?.glue, 0);
  assert.equal(empty?.edited, 0);
  const renamed = [
    "diff --git a/src/a.rs b/src/b.rs",
    "similarity index 100%",
    "rename from src/a.rs",
    "rename to src/b.rs",
  ].join("\n");
  const result = proof(renamed);
  assert.equal(result?.pass, true);
  assert.deepEqual(result?.files, ["src/b.rs"]);
  assert.deepEqual(hygiene.findDiffViolations(renamed), []);
});

test("renamed file with one edit", () => {
  const marker = `// eslint-${lintDisable}-next-line no-console`;
  const removed = ["function f() {", marker, "  const n = 1;", "}"];
  const added = ["function f() {", marker, "  const n = 2;", "}"];
  const diff = [
    "diff --git a/src/a.ts b/src/b.ts",
    "similarity index 80%",
    "rename from src/a.ts",
    "rename to src/b.ts",
    "--- a/src/a.ts",
    "+++ b/src/b.ts",
    "@@ -1,4 +10,4 @@",
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ].join("\n");
  const result = proof(diff);
  assert.equal(result?.pass, false);
  assert.equal(result?.failures?.length, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
  assert.equal(result?.failures?.[0]?.side, "added");
  assert.equal(result?.failures?.[0]?.file, "src/b.ts");
  assert.equal(result?.failures?.[0]?.line, 12);
  const hits = hygiene.findDiffViolations(diff);
  assert.equal(
    hits.some((hit) => hit.rule === lintDisable && hit.file === "src/b.ts"),
    true,
  );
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

test("pub and pub(crate) are widened", () => {
  for (const vis of ["pub", "pub(crate)"]) {
    const result = proof(move("src/a.rs", ["fn f() {}"], "src/a/b.rs", [`${vis} fn f() {}`]));
    assert.equal(result?.pass, false);
    assert.equal(result?.failures?.[0]?.reason, "visibility-widened");
  }
  const narrower = proof(
    move("src/a.rs", ["pub fn f() {}"], "src/a/b.rs", ["pub(super) fn f() {}"]),
  );
  assert.equal(narrower?.pass, true);
});

test("pub(super) into child and sibling passes", () => {
  const child = proof(move("src/a.rs", ["fn f() {}"], "src/a/b.rs", ["pub(super) fn f() {}"]));
  const sibling = proof(move("src/a.rs", ["fn f() {}"], "src/b.rs", ["pub(super) fn f() {}"]));
  assert.equal(child?.pass, true);
  assert.equal(sibling?.pass, true);
});

test("pub(super) into a child passes", () => {
  const fromFile = proof(move("src/a.rs", ["fn f() {}"], "src/a/b.rs", ["pub(super) fn f() {}"]));
  const fromMod = proof(
    move("src/a/mod.rs", ["fn f() {}"], "src/a/b.rs", ["pub(super) fn f() {}"]),
  );
  const fromLib = proof(move("src/lib.rs", ["fn f() {}"], "src/a.rs", ["pub(super) fn f() {}"]));
  const fromMain = proof(move("src/main.rs", ["fn f() {}"], "src/a.rs", ["pub(super) fn f() {}"]));
  assert.equal(fromFile?.pass, true);
  assert.equal(fromMod?.pass, true);
  assert.equal(fromLib?.pass, true);
  assert.equal(fromMain?.pass, true);
});

test("pub(super) into a sibling passes", () => {
  const root = proof(move("src/a.rs", ["fn f() {}"], "src/b.rs", ["pub(super) fn f() {}"]));
  const nested = proof(move("src/a/b.rs", ["fn f() {}"], "src/a/c.rs", ["pub(super) fn f() {}"]));
  assert.equal(root?.pass, true);
  assert.equal(nested?.pass, true);
});

test("pub(super) into a grandchild or unrelated module is widened", () => {
  const grand = proof(move("src/a.rs", ["fn f() {}"], "src/a/b/c.rs", ["pub(super) fn f() {}"]));
  const unrelated = proof(move("src/a.rs", ["fn f() {}"], "src/c/d.rs", ["pub(super) fn f() {}"]));
  assert.equal(grand?.failures?.[0]?.reason, "visibility-widened");
  assert.equal(unrelated?.failures?.[0]?.reason, "visibility-widened");
});

test("export with former import passes", () => {
  const diff = [
    replace("src/a.ts", ["function f() { return 1; }"], ['import { f } from "./b";']),
    addFile("src/b.ts", ["export function f() { return 1; }"]),
  ].join("\n");
  assert.equal(proof(diff)?.pass, true);
});

test("export without former import is widened", () => {
  const diff = move("src/a.ts", ["function f() { return 1; }"], "src/b.ts", [
    "export function f() { return 1; }",
  ]);
  const result = proof(diff);
  assert.equal(result?.pass, false);
  assert.equal(result?.failures?.[0]?.reason, "visibility-widened");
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

test("side-effect import is never glue", () => {
  const diff = move("src/a.ts", ["function f() { return 1; }"], "src/b.ts", [
    'import "./polyfill";',
    "function f() { return 1; }",
  ]);
  const result = proof(diff);
  assert.equal(result?.glue, 0);
  assert.equal(result?.failures?.length, 1);
  assert.equal(result?.failures?.[0]?.reason, "changed");
});

test("counts match the fixture", () => {
  const diff = fixture();
  const result = proof(diff);
  const again = proof(diff);
  assert.equal(result?.moved, 3);
  assert.equal(result?.glue, 3);
  assert.equal(result?.edited, 1);
  assert.equal(result?.pass, false);
  assert.equal(result?.failures?.length, 1);
  assert.equal(result?.edited, result?.failures?.length);
  assert.deepEqual(again, result);
});

test("summary prints counts apart", () => {
  const text = hygiene.formatMoveSummary?.(proof(fixture())) ?? "";
  assert.match(text, /moved 3\b/);
  assert.match(text, /glue 3\b/);
  assert.match(text, /edited 1\b/);
  assert.match(text, /let w = 1/);
});

test("summary shows the changed line", () => {
  const text =
    hygiene.formatMoveSummary?.(proof(move("src/a.rs", rustFn("1"), "src/b.rs", rustFn("2")))) ??
    "";
  assert.match(text, /src\/b\.rs added 3 changed\s+let n = 2/);
});

test("summary is appended to the step file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "move-proof-"));
  const file = path.join(dir, "step.md");
  writeFileSync(file, "kept\n");
  try {
    hygiene.writeMoveSummary?.(proof(fixture()), file, {});
    const body = readFileSync(file, "utf8");
    assert.equal(body.startsWith("kept\n"), true);
    assert.match(body, /moved 3\b/);
    assert.match(body, /glue 3\b/);
    assert.match(body, /edited 1\b/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("summary skips an empty path", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "move-proof-"));
  const file = path.join(dir, "step.md");
  const absent = path.join(dir, "absent.md");
  writeFileSync(file, "kept\n");
  try {
    const wrote = hygiene.writeMoveSummary?.(proof(""), file, {});
    assert.equal(wrote, true);
    const after = readFileSync(file, "utf8");
    assert.equal(after.startsWith("kept\n"), true);
    assert.notEqual(after, "kept\n");
    hygiene.writeMoveSummary?.(proof(""), "", {});
    hygiene.writeMoveSummary?.(proof(""), undefined, {});
    assert.equal(readFileSync(file, "utf8"), after);
    assert.equal(existsSync(absent), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("isProductionPath is strict true or false", () => {
  assert.equal(hygiene.isProductionPath?.(".github/workflows/ci.yml"), true);
  assert.equal(hygiene.isProductionPath?.("docs/package.json"), true);
  assert.equal(hygiene.isProductionPath?.("docs/x.ts"), true);
  assert.equal(hygiene.isProductionPath?.("docs/a.md"), false);
  assert.equal(hygiene.isProductionPath?.(".github/PULL_REQUEST_TEMPLATE.md"), false);
  assert.equal(hygiene.isProductionPath?.("scripts/move-proof.test.mjs"), false);
});

test("rust source with inline test is production", () => {
  assert.equal(hygiene.isProductionPath?.("crates/gwen-core/src/world.rs"), true);
  assert.equal(hygiene.isProductionPath?.("crates/gwen-core/src/world_test.rs"), false);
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
  assert.equal(hygiene.findDiffViolations(diff).some((hit) => hit.rule === "unwrap"), true);
  const header = readFileSync(new URL("./check-diff-hygiene.mjs", import.meta.url), "utf8").slice(0, 1200);
  assert.match(header, /same-file match stays in the scan/);
});

test("a test title is not a lint bypass", () => {
  const title = ['test("a moved lint-', 'disable passes", () => {'].join("");
  const titled = [
    "diff --git a/scripts/move-proof.test.mjs b/scripts/move-proof.test.mjs",
    "--- /dev/null",
    "+++ b/scripts/move-proof.test.mjs",
    "@@ -0,0 +1,1 @@",
    "+" + title,
  ].join("\n");
  assert.equal(hygiene.findDiffViolations(titled).some((hit) => hit.rule === lintDisable), true);
});
