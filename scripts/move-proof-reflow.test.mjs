import assert from "node:assert/strict";
import test from "node:test";
import { addFile, patchFile } from "./move-proof-fixtures.mjs";
import { formatMoveSummary, moveProof } from "./move-proof.mjs";

const FORMER = "src/lib.rs";
const CREATED = "src/world_tests.rs";

/**
 * The inline `mod tests {` of `src/lib.rs` (old lines: head 2, body 3.., closer after)
 * becomes `mod <to>;` plus a created file holding `added`. `removed` is the body of the module.
 */
function reflow({ removed, added, to = "world_tests" }) {
  const rows = [" pub struct T;", "-mod tests {", ...removed.map((line) => `-${line}`), "-}"];
  rows.push(`+mod ${to};`, " pub fn keep() {}");
  const file = `src/${to}.rs`;
  const diff = `${patchFile(FORMER, rows)}\n${addFile(file, added)}\n`;
  const wrappers = [
    { file: FORMER, side: "removed", line: 2, text: "mod tests {" },
    { file: FORMER, side: "removed", line: removed.length + 3, text: "}" },
  ];
  return { diff, file, wrappers };
}
const verdict = (proof) => [proof.pass, proof.edited, proof.failures];
const rows = (proof) =>
  proof.failures.map(({ file, side, line, text }) => ({ file, side, line, text }));
// The reflowed body without the mutation passes; with it the two wrapper rows and the mutated row fail.
function refuses({ removed, added, mutated, at }) {
  assert.deepEqual(verdict(moveProof(reflow({ removed, added }).diff)), [true, 0, []]);
  const { diff, file, wrappers } = reflow({ removed, added: mutated });
  const proof = moveProof(diff);
  const row = { file, side: "added", line: at, text: mutated[at - 1] };
  assert.equal(proof.pass, false);
  for (const expected of [...wrappers, row])
    assert.deepEqual(
      rows(proof).filter((r) => r.line === expected.line && r.file === expected.file),
      [expected],
    );
  assert.ok(formatMoveSummary(proof).includes(`${file} added ${at} `));
  assert.ok(formatMoveSummary(proof).includes(mutated[at - 1]));
}

test("reflow accepts a joined statement in a renamed module", () => {
  const { diff } = reflow({
    removed: ["    let n =", "        f(a, b);"],
    added: ["let n = f(a, b);"],
  });
  const proof = moveProof(diff);
  assert.deepEqual(verdict(proof), [true, 0, []]);
  assert.equal(proof.glue, 1);
});

test("reflow accepts a split statement", () => {
  const { diff } = reflow({
    removed: ["assert!(world", "    .f(1));"],
    added: ["assert!(", "    world.f(1)", ");"],
  });
  assert.deepEqual(verdict(moveProof(diff)), [true, 0, []]);
});

test("reflow accepts a moved brace", () => {
  const removed = ["fn t() -> R", "{", "}", "fn u(", ") -> R {", "}"];
  const added = ["fn t() -> R {", "}", "fn u() -> R", "{", "}"];
  assert.deepEqual(verdict(moveProof(reflow({ removed, added }).diff)), [true, 0, []]);
});

test("reflow accepts a trailing comma dropped on a join", () => {
  const removed = ["fn feed(", "    a: u8,", "    b: u8,", ") {", "}"];
  const added = ["fn feed(a: u8, b: u8) {", "}"];
  assert.deepEqual(verdict(moveProof(reflow({ removed, added }).diff)), [true, 0, []]);
});

test("reflow accepts a reflowed module of the same name", () => {
  const { diff } = reflow({
    removed: ["    let n =", "        f(a, b);"],
    added: ["let n = f(a, b);"],
    to: "tests",
  });
  const proof = moveProof(diff);
  assert.deepEqual(verdict(proof), [true, 0, []]);
  assert.equal(proof.glue, 1);
});

test("reflow exempts the reflowed assert line", () => {
  const { diff, file } = reflow({
    removed: ["assert!(world", "    .f(1));"],
    added: ["assert!(", "    world.f(1)", ");"],
  });
  const proof = moveProof(diff);
  assert.equal(proof.pass, true);
  assert.ok(proof.exempt.some((item) => item.file === file && item.line === 1));
});

test("reflow refuses a changed literal", () => {
  const removed = ["    let n =", "        f(a, 1);"];
  const mutated = ["let n = f(a, 2);"];
  refuses({ removed, added: ["let n = f(a, 1);"], mutated, at: 1 });
});

test("reflow refuses a changed identifier", () => {
  const removed = ["    let n =", "        f(a, b);"];
  refuses({ removed, added: ["let n = f(a, b);"], mutated: ["let n = g(a, b);"], at: 1 });
});

test("reflow refuses a one-tuple comma dropped", () => {
  const removed = ["    let t =", "        (x,);"];
  refuses({ removed, added: ["let t = (x,);"], mutated: ["let t = (x);"], at: 1 });
});

test("reflow refuses a space changed inside a string", () => {
  const removed = ["    let s =", '        "a b";'];
  refuses({ removed, added: ['let s = "a b";'], mutated: ['let s = "a  b";'], at: 1 });
});

test("reflow refuses a changed comment", () => {
  const removed = ["    let n =", "        f();", "    // first note"];
  const added = ["let n = f();", "// first note"];
  refuses({ removed, added, mutated: ["let n = f();", "// second note"], at: 2 });
});

test("reflow refuses two tokens glued together", () => {
  const removed = ["    let x", "        = 1;"];
  refuses({ removed, added: ["let x = 1;"], mutated: ["letx = 1;"], at: 1 });
});

test("reflow judges two modules apart and is stable on a second call", () => {
  const body = (name, call) => [`    let ${name} =`, `        ${call};`];
  const rowsOf = [
    " pub struct T;",
    "-mod a {",
    ...body("n", "f(1)").map((l) => `-${l}`),
    "-}",
    "-mod b {",
    ...body("m", "g(2)").map((l) => `-${l}`),
    "-}",
  ];
  rowsOf.push("+mod a2;", "+mod b2;", " pub fn keep() {}");
  const parts = [patchFile(FORMER, rowsOf)];
  parts.push(addFile("src/a2.rs", ["let n = f(1);"]));
  parts.push(addFile("src/b2.rs", ["let m = g(3);"]));
  const diff = `${parts.join("\n")}\n`;
  const first = moveProof(diff);
  const seen = rows(first);
  assert.equal(first.pass, false);
  assert.ok(
    !seen.some((row) => row.file === "src/a2.rs" || (row.side === "removed" && row.line <= 5)),
  );
  const ours = [
    { file: FORMER, side: "removed", line: 6, text: "mod b {" },
    { file: FORMER, side: "removed", line: 9, text: "}" },
    { file: "src/b2.rs", side: "added", line: 1, text: "let m = g(3);" },
  ];
  for (const row of ours)
    assert.deepEqual(
      seen.filter((r) => r.file === row.file && r.line === row.line),
      [row],
    );
  assert.deepEqual(moveProof(diff), first);
});

// A span with lifetimes, a label, a char `'}'`, a char `'a'` and the string `"\""`: every break of the
// reflow falls after a lifetime or a label quote and before the next quote, and around the string.
const LITERALS = [
  "fn pick<'a>(s: &'a str, n: u8) -> &'static str {",
  "    'outer: loop { let c = '}'; let d = 'a'; let q = \"\\\"\"; break 'outer; }",
  "    s",
  "}",
];
const LITERALS_REFLOWED = [
  "fn pick<'a>(",
  "    s: &'a str,",
  "    n: u8,",
  ") -> &'static str {",
  "    'outer:",
  "    loop {",
  "        let c = '}';",
  "        let d =",
  "            'a';",
  "        let q =",
  '            "\\"";',
  "        break",
  "            'outer;",
  "    }",
  "    s",
  "}",
];

test("reflow accepts lifetimes, labels, char and escaped literals", () => {
  const { diff } = reflow({ removed: LITERALS, added: LITERALS_REFLOWED });
  assert.deepEqual(verdict(moveProof(diff)), [true, 0, []]);
});

test("reflow refuses a changed char literal", () => {
  const mutated = LITERALS_REFLOWED.map((line) =>
    line === "            'a';" ? "            'b';" : line,
  );
  refuses({ removed: LITERALS, added: LITERALS_REFLOWED, mutated, at: 9 });
});

test("reflow refuses a multi-char operator split in two", () => {
  const removed = ["    let n =", "        a && b;"];
  refuses({ removed, added: ["let n = a && b;"], mutated: ["let n = a & &b;"], at: 1 });
  const arrow = ["fn t() -> R", "{", "}"];
  refuses({ removed: arrow, added: ["fn t() -> R {", "}"], mutated: ["fn t() - > R {", "}"], at: 1 });
});

test("reflow still joins a method chain split after a question mark", () => {
  const removed = ["    let n = x?", "        .f();"];
  const { diff } = reflow({ removed, added: ["let n = x?.f();"] });
  assert.deepEqual(verdict(moveProof(diff)), [true, 0, []]);
});
