import assert from "node:assert/strict";
import test from "node:test";
import { addFile, patchFile, RUST_ATTR, RUST_FNS, RUST_IMPL, RUST_USE, rustSplit } from "./move-proof-fixtures.mjs";
import { formatMoveSummary, moveProof } from "./move-proof.mjs";

const failure = (file, side, line, text) => ({ file, side, line, text, reason: "changed" });
// A fixture whose child holds the default lines plus `extra`, at `at`.
function withChild(extra, at = Infinity) {
  const lines = rustSplit().childLines.slice();
  lines.splice(Math.min(at, lines.length), 0, ...extra);
  return rustSplit({ child: lines });
}
const verdict = (proof) => [proof.pass, proof.edited, proof.failures];

test("case 1 accepts impl, brace and use", () => {
  const { diff, baseText } = rustSplit();
  assert.deepEqual(verdict(moveProof(diff, baseText)), [true, 0, []]);
  assert.equal(moveProof(diff).pass, false);
});

test("case 1 impl absent from base fails once", () => {
  const { diff, baseText, child, childLines } = withChild(["impl U {"]);
  const proof = moveProof(diff, baseText);
  assert.deepEqual(proof.failures, [failure(child, "added", childLines.length, "impl U {")]);
  assert.ok(formatMoveSummary(proof).includes(`${child} added ${childLines.length} changed impl U {`));
});

const CFG = "#[cfg(x)]";
function cfgSplit({ before = [], moved = [], childExtra = [] } = {}) {
  const former = "src/engine.rs";
  const rows = [" pub struct T;", " ", ...before, `-${CFG}`, "-fn a() {}", `-${CFG}`, "-fn b() {}", ...moved];
  rows.push(`+${CFG}`, "+mod m;", " ", " pub fn keep() {}");
  const old = rows.filter((row) => row[0] !== "+").map((row) => row.slice(1));
  const diff = [patchFile(former, rows), addFile("src/engine/m.rs", ["fn a() {}", "fn b() {}", ...childExtra])].join("\n");
  return { former, diff: `${diff}\n`, baseText: { [former]: `${old.join("\n")}\n` }, old };
}

test("case 2 accepts moved cfg lines", () => {
  const { diff, baseText } = cfgSplit();
  assert.deepEqual(verdict(moveProof(diff, baseText)), [true, 0, []]);
});

test("case 2 other cfg expression fails once", () => {
  const { diff, baseText, former, old } = cfgSplit({
    moved: ["-#[cfg(y)]", "-fn c() {}"],
    childExtra: ["fn c() {}"],
  });
  const line = old.indexOf("#[cfg(y)]") + 1;
  const proof = moveProof(diff, baseText);
  assert.deepEqual(proof.failures, [failure(former, "removed", line, "#[cfg(y)]")]);
  assert.equal(
    formatMoveSummary(proof),
    "moved 4 glue 1 edited 1\nsrc/engine.rs removed 7 changed #[cfg(y)]",
  );
});

test("case 2 stayed next line fails once", () => {
  const { diff, baseText, former } = cfgSplit({ before: [`-${CFG}`, " fn stay() {}"] });
  assert.deepEqual(moveProof(diff, baseText).failures, [failure(former, "removed", 3, CFG)]);
});

test("Happy, split a Rust file", () => {
  const { diff, baseText } = rustSplit();
  const proof = moveProof(diff, baseText);
  assert.deepEqual([proof.pass, proof.moved, proof.glue, proof.edited], [true, RUST_FNS.length, 5, 0]);
});

test("Unhappy, a hidden edit", () => {
  const edited = rustSplit().childLines.map((line) => (line === "        1" ? "        10" : line));
  const { diff, baseText, child } = rustSplit({ child: edited });
  const proof = moveProof(diff, baseText);
  const line = edited.indexOf("        10") + 1;
  assert.deepEqual(proof.failures, [failure(child, "added", line, "        10")]);
});

test("rust boundaries", () => {
  const one = rustSplit();
  const two = rustSplit({ former: "src/render.rs" });
  const both = `${one.diff}${two.diff}`;
  const baseText = { ...one.baseText, ...two.baseText };
  const first = moveProof(both, baseText);
  assert.deepEqual([first.pass, first.edited, first.moved], [true, 0, 2 * RUST_FNS.length]);
  assert.deepEqual(moveProof(both, baseText), first);
  assert.equal(moveProof("", baseText).pass, true);
  const none = moveProof(one.diff);
  assert.ok(none.failures.length > 0);
  assert.deepEqual(moveProof(one.diff, {}), none);
});

test("case 1 extra closing brace fails", () => {
  const { diff, baseText, child, childLines } = withChild(["}"]);
  const failures = moveProof(diff, baseText).failures;
  assert.deepEqual(failures, [failure(child, "added", childLines.length, "}")]);
});

test("case 1 non-adjacent attribute fails", () => {
  const { diff, baseText, child } = rustSplit({ mid: [RUST_ATTR, "// docs", "impl T {"] });
  assert.deepEqual(moveProof(diff, baseText).failures, [failure(child, "added", 3, RUST_ATTR)]);
});

test("case 1 unrelated use fails", () => {
  const { diff, baseText, child } = withChild(["use other::Thing;"], 1);
  const failures = moveProof(diff, baseText).failures;
  assert.deepEqual(failures, [failure(child, "added", 2, "use other::Thing;")]);
});

test("case 1 use to former module passes", () => {
  const { diff, baseText } = withChild(["use super::Config;"], 1);
  const proof = moveProof(diff, baseText);
  assert.deepEqual(verdict(proof), [true, 0, []]);
});

test("case 1 use to declaring module passes", () => {
  const lines = rustSplit().childLines.slice();
  lines.splice(1, 0, "use super::helpers::{one, two};");
  const { diff, baseText } = rustSplit({ helpers: true, child: lines });
  const proof = moveProof(diff, baseText);
  assert.deepEqual(verdict(proof), [true, 0, []]);
});

test("case 1 whole impl moved passes", () => {
  const former = "src/engine.rs";
  const block = [RUST_ATTR, RUST_IMPL, ...RUST_FNS, "}"];
  const rows = [" pub struct T;", "+mod split;", ...block.map((line) => `-${line}`), " pub fn keep() {}"];
  const diff = `${patchFile(former, rows)}\n${addFile("src/engine/split.rs", block)}\n`;
  const baseText = { [former]: `${["pub struct T;", ...block, "pub fn keep() {}"].join("\n")}\n` };
  const proof = moveProof(diff, baseText);
  assert.deepEqual(verdict(proof), [true, 0, []]);
  assert.deepEqual(proof, moveProof(diff));
});

test("case 1 stray removed brace fails", () => {
  const former = "src/engine.rs";
  const keep = [RUST_ATTR, RUST_IMPL, "    pub fn keep(&self) {}", "}"];
  const rows = [` ${RUST_USE}`, " pub struct T;", "-}", "+mod split;", ...RUST_FNS.map((line) => `-${line}`)];
  const base = [RUST_USE, "pub struct T;", "}", ...RUST_FNS, ...keep];
  const child = [RUST_USE, RUST_ATTR, RUST_IMPL, ...RUST_FNS, "}"];
  const diff = `${patchFile(former, [...rows, ...keep.map((line) => ` ${line}`)])}\n${addFile("src/engine/split.rs", child)}\n`;
  const proof = moveProof(diff, { [former]: `${base.join("\n")}\n` });
  assert.deepEqual(proof.failures.map(({ file, side, text }) => [file, side, text.trim()]), [[former, "removed", "}"]]);
});
