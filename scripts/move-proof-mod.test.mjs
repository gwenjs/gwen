import assert from "node:assert/strict";
import test from "node:test";
import { addFile, patchFile } from "./move-proof-fixtures.mjs";
import { formatMoveSummary, moveProof } from "./move-proof.mjs";

const failure = (file, side, line, text) => ({ file, side, line, text, reason: "changed" });
// A body with a nested block on separate lines: its closer is the last `}`, never the first.
const BODY = ["fn a() {", "    x();", "}"];

/**
 * An inline `mod <name> {` of `former` that becomes `mod <to>;` plus a created
 * file holding `child`. The removed lines are the head (old line 2), BODY (3-5)
 * and the closer (6); `stray` adds a second removed `}` at old line 7.
 */
function modSplit({
  former = "src/lib.rs",
  name = "tests",
  to = name,
  child = BODY,
  stray = false,
  vis = "",
} = {}) {
  const root = /\/(?:lib|main|mod)\.rs$/.test(former);
  const dir = root ? former.replace(/\/[^/]*$/, "") : former.replace(/\.rs$/, "");
  const created = `${dir}/${to}.rs`;
  const rows = [" pub struct T;", `-mod ${name} {`, ...BODY.map((line) => `-${line}`), "-}"];
  if (stray) rows.push("-}");
  rows.push(`+${vis}mod ${to};`, " pub fn keep() {}");
  const diff = `${patchFile(former, rows)}\n${addFile(created, child)}\n`;
  return { former, created, diff };
}
// A second former file whose `tests` module moved out and is accepted.
const pair = () => modSplit({ former: "src/engine.rs" });
const verdict = (proof) => [proof.pass, proof.edited, proof.failures];

test("case 3 accepts a mod body moved to a created file", () => {
  const proof = moveProof(modSplit().diff);
  assert.deepEqual(verdict(proof), [true, 0, []]);
  assert.equal(proof.glue, 1);
});

test("case 3 accepts a mod renamed to a created sibling", () => {
  const proof = moveProof(modSplit({ to: "world_tests" }).diff);
  assert.deepEqual(verdict(proof), [true, 0, []]);
  assert.equal(proof.glue, 1);
});

test("case 3 same name extra line fails once", () => {
  const { diff, created } = modSplit({ child: [...BODY, "extra();"] });
  const proof = moveProof(diff);
  assert.deepEqual(proof.failures, [failure(created, "added", 4, "extra();")]);
  assert.ok(formatMoveSummary(proof).includes(`${created} added 4 changed extra();`));
});

test("case 3 renamed extra line fails the wrapper too", () => {
  const main = modSplit({ to: "world_tests", child: [...BODY, "extra();"] });
  const proof = moveProof(`${main.diff}${pair().diff}`);
  assert.deepEqual(proof.failures, [
    failure(main.created, "added", 4, "extra();"),
    failure(main.former, "removed", 2, "mod tests {"),
    failure(main.former, "removed", 6, "}"),
  ]);
});

test("case 3 renamed with a span line left fails three", () => {
  // `    x();` leaves the former file and is absent from the created one.
  const main = modSplit({ to: "world_tests", child: ["fn a() {", "}"] });
  const proof = moveProof(`${main.diff}${pair().diff}`);
  assert.deepEqual(proof.failures, [
    failure(main.former, "removed", 2, "mod tests {"),
    failure(main.former, "removed", 4, "    x();"),
    failure(main.former, "removed", 6, "}"),
  ]);
});

test("case 3 second removed brace fails once", () => {
  const main = modSplit({ stray: true });
  const proof = moveProof(main.diff);
  assert.deepEqual(proof.failures, [failure(main.former, "removed", 7, "}")]);
});

test("case 3 unpaired removed mod line stays a failure", () => {
  const rows = [" pub struct T;", "-mod tests {", "-}", " pub fn keep() {}"];
  const lone = patchFile("src/lib.rs", rows);
  const proof = moveProof(`${lone}\n${pair().diff}`);
  assert.equal(proof.failures.length, 2);
  assert.ok(proof.failures.every((item) => item.file === "src/lib.rs" && item.side === "removed"));
});

test("case 3 mod line without a created file fails", () => {
  const rows = [" pub struct T;", "-mod tests {", "-}", "+mod tests;", " pub fn keep() {}"];
  const lone = patchFile("src/lib.rs", rows);
  const proof = moveProof(`${lone}\n${pair().diff}`);
  assert.deepEqual(proof.failures, [
    failure("src/lib.rs", "added", 2, "mod tests;"),
    failure("src/lib.rs", "removed", 2, "mod tests {"),
    failure("src/lib.rs", "removed", 3, "}"),
  ]);
});

test("case 3 gives the same passing result with baseText", () => {
  const { diff, former } = modSplit();
  const base = ["pub struct T;", "mod tests {", ...BODY, "}", "pub fn keep() {}"];
  const withBase = moveProof(diff, { [former]: `${base.join("\n")}\n` });
  const without = moveProof(diff);
  assert.equal(withBase.pass, true);
  assert.equal(without.pass, true);
  assert.deepEqual(withBase, without);
});

test("case 3 accepts two renamed modules in one file", () => {
  const rows = [" pub struct T;"];
  for (const [name, fn] of [
    ["a", "one"],
    ["b", "two"],
  ])
    rows.push(`-mod ${name} {`, `-fn ${fn}() {`, `-    ${fn}();`, "-}", "-}");
  rows.push("+mod a2;", "+mod b2;", " pub fn keep() {}");
  const parts = [patchFile("src/lib.rs", rows)];
  parts.push(addFile("src/a2.rs", ["fn one() {", "    one();", "}"]));
  parts.push(addFile("src/b2.rs", ["fn two() {", "    two();", "}"]));
  const proof = moveProof(`${parts.join("\n")}\n`);
  assert.deepEqual(verdict(proof), [true, 0, []]);
  assert.equal(proof.glue, 2);
});

test("case 3 second call returns an equal result", () => {
  const { diff } = modSplit();
  const first = moveProof(diff);
  assert.equal(first.pass, true);
  assert.deepEqual(moveProof(diff), first);
});

test("case 3 accepts a module with an empty body", () => {
  const rows = [" pub struct T;", "-mod x {", "-}", "+mod x;", " pub fn keep() {}"];
  const diff = `${patchFile("src/lib.rs", rows)}\n${addFile("src/x.rs", [])}\n`;
  const proof = moveProof(diff);
  assert.deepEqual(verdict(proof), [true, 0, []]);
  assert.equal(proof.glue, 1);
});

test("case 3 a private mod made pub fails the wrapper", () => {
  const main = modSplit({ vis: "pub " });
  const proof = moveProof(`${main.diff}${pair().diff}`);
  assert.deepEqual(proof.failures, [
    failure(main.former, "removed", 2, "mod tests {"),
    failure(main.former, "removed", 6, "}"),
  ]);
});

test("case 3 a private mod renamed and made pub fails the wrapper", () => {
  const main = modSplit({ to: "world_tests", vis: "pub " });
  const proof = moveProof(`${main.diff}${pair().diff}`);
  assert.deepEqual(proof.failures, [
    failure(main.former, "removed", 2, "mod tests {"),
    failure(main.former, "removed", 6, "}"),
  ]);
});
