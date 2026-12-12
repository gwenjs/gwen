import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addFile, deleteFile, move, patchFile } from "./move-proof-fixtures.mjs";
import { formatMoveSummary, moveProof } from "./move-proof.mjs";

const fn = (name) => `export function ${name}() {}`;
const failure = (file, line, text, reason = "changed") => ({
  file,
  side: "added",
  line,
  text,
  reason,
});
const diffOf = (...parts) => `${parts.join("\n")}\n`;
const rows = (sign, lines) => lines.map((line) => `${sign}${line}`);

/**
 * Fixture F: a.ts loses `f` and `g`, the created b.ts gains them, a.ts gains
 * `after`. `lost` are more base lines of a.ts that leave, `gained` more lines
 * of b.ts.
 */
function fixtureF(after, { lost = [], gained = [], extra = [] } = {}) {
  const removed = [fn("f"), fn("g"), ...lost];
  return [
    patchFile("a.ts", [...rows("-", removed), ...rows("+", after)]),
    addFile("b.ts", [fn("f"), fn("g"), ...gained]),
    ...extra,
  ];
}
const named = 'export { f, g } from "./b";';

test("multi-line export is glue", () => {
  const proof = moveProof(diffOf(...fixtureF(["export {", "  f,", "  g,", '} from "./b";'])));
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.moved, 2);
  assert.equal(proof.glue, 4);
  assert.equal(proof.edited, 0);
});

test("changed name in multi-line export", () => {
  const proof = moveProof(diffOf(...fixtureF(["export {", "  f,", "  h,", '} from "./b";'])));
  assert.deepEqual(proof.failures, [failure("a.ts", 3, "  h,")]);
  assert.equal(proof.moved, 2);
  assert.equal(proof.glue, 3);
});

test("named re-export passes", () => {
  const proof = moveProof(diffOf(...fixtureF([named])));
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.edited, 0);
  assert.equal(proof.glue, 1);
});

test("type re-export passes", () => {
  const one = moveProof(diffOf(...fixtureF(['export type { f, g } from "./b";'])));
  assert.deepEqual(one.failures, []);
  assert.equal(one.edited, 0);
  const many = moveProof(diffOf(...fixtureF(["export type {", "  f,", "  g,", '} from "./b";'])));
  assert.deepEqual(many.failures, []);
  assert.equal(many.edited, 0);
});

test("export star into created file passes", () => {
  const proof = moveProof(diffOf(...fixtureF(['export * from "./b";'])));
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.edited, 0);
});

test("name that did not move fails", () => {
  const proof = moveProof(diffOf(...fixtureF([named, 'export { h } from "./b";'])));
  assert.deepEqual(proof.failures, [failure("a.ts", 2, 'export { h } from "./b";')]);
  assert.equal(
    formatMoveSummary(proof),
    'moved 2 glue 1 edited 1\na.ts added 2 changed export { h } from "./b";',
  );
});

test("name not exported at base fails", () => {
  const proof = moveProof(
    diffOf(
      ...fixtureF([named, 'export { h } from "./b";'], {
        lost: ["function h() {}"],
        gained: ["function h() {}"],
      }),
    ),
  );
  assert.deepEqual(proof.failures, [failure("a.ts", 2, 'export { h } from "./b";')]);
});

test("path with no moved line fails", () => {
  const guard = 'export { f } from "./c";';
  const alone = moveProof(diffOf(...fixtureF([named, guard])));
  assert.deepEqual(alone.failures, [failure("a.ts", 2, guard)]);
  // c.ts received a moved line, but from another old path.
  const other = 'export { k } from "./c";';
  const elsewhere = moveProof(
    diffOf(
      ...fixtureF([named, other], {
        extra: [move("d.ts", [fn("k")], "c.ts", [fn("k")]).trimEnd()],
      }),
    ),
  );
  assert.deepEqual(elsewhere.failures, [failure("a.ts", 2, other)]);
  // A created c.ts that received a moved line from another old path takes no `export *`.
  const star = 'export * from "./c";';
  const created = moveProof(
    diffOf(
      ...fixtureF([named, star], {
        extra: [patchFile("d.ts", rows("-", [fn("k")])), addFile("c.ts", [fn("k")])],
      }),
    ),
  );
  assert.deepEqual(created.failures, [failure("a.ts", 2, star)]);
});

test("export star into existing file fails", () => {
  const star = 'export * from "./c";';
  const proof = moveProof(
    diffOf(
      ...fixtureF([named, star], {
        lost: [fn("h")],
        extra: [patchFile("c.ts", [" export const k = 1;", `+${fn("h")}`])],
      }),
    ),
  );
  assert.deepEqual(proof.failures, [failure("a.ts", 2, star)]);
});

test("export star with gained export fails", () => {
  const star = 'export * from "./c";';
  const proof = moveProof(
    diffOf(
      ...fixtureF([named, star], {
        lost: [fn("k"), "function h() {}"],
        extra: [addFile("c.ts", [fn("k"), fn("h")])],
      }),
    ),
  );
  assert.deepEqual(proof.failures, [
    failure("c.ts", 2, fn("h"), "visibility-widened"),
    failure("a.ts", 2, star),
  ]);
});

// A6 fixture: a.ts loses `f`, the created b.ts gains it, x.ts has no moved line.
function swapFixture(xRows, { x = "x.ts", from = "a.ts", to = "b.ts", lost = [fn("f")] } = {}) {
  return [patchFile(from, rows("-", lost)), addFile(to, lost), patchFile(x, xRows)];
}
const imp = (name, spec) => `import { ${name} } from "${spec}";`;

test("TS import swap beside a move passes", () => {
  const proof = moveProof(diffOf(...swapFixture([`-${imp("f", "./a")}`, `+${imp("f", "./b")}`])));
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.moved, 1);
  assert.equal(proof.glue, 1);
  assert.equal(proof.edited, 0);
});

test("Rust use swap beside a move passes", () => {
  const proof = moveProof(
    diffOf(
      ...swapFixture(["-use a::f;", "+use b::f;"], {
        x: "src/x.rs",
        from: "src/a.rs",
        to: "src/b.rs",
        lost: ["pub fn f() {}"],
      }),
    ),
  );
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.glue, 1);
});

test("swap with old file deleted passes", () => {
  const body = [fn("f"), 'export { Foo } from "./z";'];
  const proof = moveProof(
    diffOf(
      move("a.ts", body, "b.ts", body).trimEnd(),
      patchFile("x.ts", [`-${imp("f, Foo", "./a")}`, `+${imp("f, Foo", "./b")}`]),
    ),
  );
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.glue, 1);
});

test("package name swap fails", () => {
  const swapped = imp("f", "pkg2");
  const proof = moveProof(
    diffOf(
      ...swapFixture([
        `-${imp("f", "./a")}`,
        `-${imp("f", "pkg")}`,
        `+${imp("f", "./b")}`,
        `+${swapped}`,
      ]),
    ),
  );
  assert.deepEqual(proof.failures, [failure("x.ts", 2, swapped)]);
});

test("swap of name not moved fails", () => {
  const swapped = imp("h", "./b");
  const proof = moveProof(
    diffOf(
      ...swapFixture([
        `-${imp("f", "./a")}`,
        `-${imp("h", "./a")}`,
        `+${imp("f", "./b")}`,
        `+${swapped}`,
      ]),
    ),
  );
  assert.deepEqual(proof.failures, [failure("x.ts", 2, swapped)]);
});

test("changed alias swap fails", () => {
  const swapped = imp("f as q", "./b");
  const proof = moveProof(
    diffOf(
      ...swapFixture([
        `-${imp("f", "./a")}`,
        `-${imp("f as k", "./a")}`,
        `+${imp("f", "./b")}`,
        `+${swapped}`,
      ]),
    ),
  );
  assert.equal(proof.failures.length, 1);
  assert.deepEqual(
    [proof.failures[0].file, proof.failures[0].line, proof.failures[0].text],
    ["x.ts", 2, swapped],
  );
});

test("Rust swap of name not moved fails", () => {
  const swapped = "use b::h;";
  const proof = moveProof(
    diffOf(
      ...swapFixture(["-use a::f;", "-use a::h;", "+use b::f;", `+${swapped}`], {
        x: "src/x.rs",
        from: "src/a.rs",
        to: "src/b.rs",
        lost: ["pub fn f() {}"],
      }),
    ),
  );
  assert.equal(proof.failures.length, 1);
  assert.deepEqual(
    [proof.failures[0].file, proof.failures[0].line, proof.failures[0].text],
    ["src/x.rs", 2, swapped],
  );
});

const rustFixture = { x: "src/x.rs", from: "src/a.rs", to: "src/b.rs", lost: ["pub fn f() {}"] };
const brief = (proof) => proof.failures.map((item) => [item.file, item.line, item.text]);

test("Rust swap to an unrelated module fails", () => {
  // The first swap is accepted; the guard line is the second one.
  const away = moveProof(
    diffOf(...swapFixture(["-use a::f;", "-use a::f;", "+use b::f;", "+use zzz::f;"], rustFixture)),
  );
  assert.deepEqual(brief(away), [["src/x.rs", 2, "use zzz::f;"]]);
  const from = moveProof(
    diffOf(...swapFixture(["-use a::f;", "-use q::f;", "+use b::f;", "+use b::f;"], rustFixture)),
  );
  assert.deepEqual(brief(from), [["src/x.rs", 2, "use b::f;"]]);
});

test("export star over lines of another file fails", () => {
  const star = 'export * from "./c";';
  const proof = moveProof(
    diffOf(
      ...fixtureF([named, star], {
        lost: [fn("h")],
        extra: [patchFile("d.ts", rows("-", [fn("k")])), addFile("c.ts", [fn("h"), fn("k")])],
      }),
    ),
  );
  assert.deepEqual(proof.failures, [failure("a.ts", 2, star)]);
});

test("swap with old file deleted needs each name", () => {
  const swapped = imp("f, k", "./b");
  const proof = moveProof(
    diffOf(
      deleteFile("a.ts", [fn("f"), fn("k")]),
      addFile("b.ts", [fn("f")]),
      addFile("c.ts", [fn("k")]),
      patchFile("x.ts", [
        `-${imp("f", "./a")}`,
        `-${imp("f, k", "./a")}`,
        `+${imp("f", "./b")}`,
        `+${swapped}`,
      ]),
    ),
  );
  assert.deepEqual(proof.failures, [failure("x.ts", 2, swapped)]);
});

test("two moved files pass", () => {
  const second = [
    patchFile("c.ts", [...rows("-", [fn("f"), fn("g")]), `+${'export { f, g } from "./d";'}`]),
    addFile("d.ts", [fn("f"), fn("g")]),
  ];
  const proof = moveProof(diffOf(...fixtureF([named], { extra: second })));
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.edited, 0);
  assert.equal(proof.moved, 4);
});

test("second call is deep-equal", () => {
  const diff = diffOf(...fixtureF([named]));
  const first = moveProof(diff);
  assert.equal(first.pass, true);
  assert.deepEqual(moveProof(diff), first);
});

test("one removed import pairs once", () => {
  const twice = imp("f", "./b");
  const proof = moveProof(
    diffOf(...swapFixture([`-${imp("f", "./a")}`, `+${imp("f", "./b")}`, `+${twice}`])),
  );
  assert.deepEqual(proof.failures, [failure("x.ts", 2, twice)]);
});

test("test paths get the same rules", () => {
  const testFile = diffOf(
    patchFile("a.test.ts", [...rows("-", [fn("f"), fn("g")]), '+export { f, g } from "./b.test";']),
    addFile("b.test.ts", [fn("f"), fn("g")]),
  );
  const proof = moveProof(testFile);
  assert.deepEqual(
    proof.tests.map((entry) => [entry.file, entry.moved, entry.failures]),
    [
      ["a.test.ts", 0, []],
      ["b.test.ts", 2, []],
    ],
  );
  assert.equal(proof.pass, true);
  const production = 'export { f } from "./b.test";';
  const crossed = moveProof(
    diffOf(
      patchFile("a.test.ts", rows("-", [fn("f")])),
      addFile("b.test.ts", [fn("f")]),
      patchFile("a.ts", [`+${production}`]),
    ),
  );
  assert.deepEqual(crossed.failures, [failure("a.ts", 1, production)]);
});

test("header drops one-line reading", () => {
  const source = readFileSync(new URL("./move-proof.mjs", import.meta.url), "utf8");
  assert.equal(source.includes("One line is read alone"), false);
  const header = source.slice(0, source.indexOf("@typedef"));
  assert.ok(header.includes("re-export"));
  assert.ok(header.includes("multi-line statement"));
});
