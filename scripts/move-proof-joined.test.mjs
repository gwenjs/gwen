import assert from "node:assert/strict";
import test from "node:test";
import { addFile, deleteFile, move, patchFile } from "./move-proof-fixtures.mjs";
import { formatMoveSummary, moveProof } from "./move-proof.mjs";

// Kind 4: a removed multi-line import joined into one added line. Test paths, unless said.
const OLD = "packages/core/tests/integration-wasm/nav.test.ts";
const NEW = "packages/physics3d/tests/integration-wasm/nav.test.ts";
const STATEMENT = [
  "import type {",
  "  Alpha,",
  "  Beta,",
  "  Gamma,",
  '} from "../../../physics3d/src/types";',
];
const JOINED = 'import type { Alpha, Beta, Gamma } from "../../src/types";';
const BODY = ['it("a", () => {', "  expect(1).toBe(1);", "});"];
const OK_OLD = "packages/core/tests/ok.test.ts";
const OK_NEW = "packages/physics3d/tests/ok.test.ts";
const OK_STATEMENT = ["import {", "  One,", "  Two,", '} from "../../physics3d/src/ok";'];
const OK_JOINED = 'import { One, Two } from "../src/ok";';
const OK_BODY = ['it("ok", () => {', "  expect(2).toBe(2);", "});"];

const pair = (oldImport, newImport, body = BODY, files = [OLD, NEW]) =>
  move(files[0], [...oldImport, "", ...body], files[1], [...[newImport].flat(), "", ...body]);
const accepted = () => pair(OK_STATEMENT, OK_JOINED, OK_BODY, [OK_OLD, OK_NEW]);
const row = (file, side, line, text) => `${file} ${side} ${line} ${text}`;
const keys = (failures) =>
  failures.map((item) => row(item.file, item.side, item.line, item.text)).sort();
const testFailures = (proof) => proof.tests.flatMap((entry) => entry.failures);
// The refused statement: its lines at the old path and its joined line.
const refused = (statement = STATEMENT, joined = JOINED, files = [OLD, NEW]) => [
  ...statement.map((text, index) => row(files[0], "removed", index + 1, text)),
  row(files[1], "added", 1, joined),
];
function assertRefused(diff, expected) {
  assert.deepEqual(keys(testFailures(moveProof(diff))), expected.sort());
}
function refusal(statement, joined) {
  assertRefused(`${pair(statement, joined)}${accepted()}`, refused(statement, joined));
}

test("joins in a moved test", () => {
  const proof = moveProof(pair(STATEMENT, JOINED));
  assert.deepEqual(proof.tests, [
    { file: OLD, moved: 0, failures: [] },
    { file: NEW, moved: BODY.length, failures: [] },
  ]);
});

test("joins in a production pair", () => {
  const files = ["packages/core/src/a/old.ts", "packages/physics3d/src/a/new.ts"];
  const joined = 'import type { Alpha, Beta, Gamma } from "../types";';
  const proof = moveProof(pair(STATEMENT, joined, BODY, files));
  assert.deepEqual(proof.failures, []);
  assert.deepEqual([proof.pass, proof.edited, proof.glue, proof.moved], [true, 0, 1, BODY.length]);
});

test("joins with the base text", () => {
  const files = ["packages/core/src/a/old.ts", "packages/physics3d/src/a/new.ts"];
  const joined = 'import type { Alpha, Beta, Gamma } from "../types";';
  const base = { [files[0]]: `${[...STATEMENT, "", ...BODY].join("\n")}\n` };
  const proof = moveProof(pair(STATEMENT, joined, BODY, files), base);
  assert.deepEqual([proof.pass, proof.edited, proof.glue, proof.moved], [true, 0, 1, BODY.length]);
});

test("joins a package name", () => {
  const statement = ["import {", "  Alpha,", "  Beta,", '} from "@gwenjs/kit";'];
  const proof = moveProof(pair(statement, 'import { Alpha, Beta } from "@gwenjs/kit";'));
  assert.deepEqual(testFailures(proof), []);
  assert.equal(proof.tests[1].moved, BODY.length);
});

test("joins a kept alias", () => {
  const statement = [
    "import {",
    "  Alpha,",
    "  Beta as B,",
    '} from "../../../physics3d/src/types";',
  ];
  const proof = moveProof(pair(statement, 'import { Alpha, Beta as B } from "../../src/types";'));
  assert.deepEqual(testFailures(proof), []);
  assert.equal(proof.tests[1].moved, BODY.length);
});

test("joins two statements in one file", () => {
  const second = ["import {", "  One,", "  Two,", '} from "../../../physics3d/src/ok";'];
  const proof = moveProof(
    pair([...STATEMENT, ...second], [JOINED, 'import { One, Two } from "../../src/ok";']),
  );
  assert.deepEqual(testFailures(proof), []);
  assert.equal(proof.tests[1].moved, BODY.length);
});

test("joins in two moved files", () => {
  const proof = moveProof(`${pair(STATEMENT, JOINED)}${accepted()}`);
  assert.deepEqual(testFailures(proof), []);
  assert.deepEqual(
    proof.tests.map((entry) => entry.moved),
    [0, BODY.length, 0, OK_BODY.length],
  );
});

test("joins the same on a 2nd call", () => {
  const diff = `${pair(STATEMENT, JOINED)}${accepted()}`;
  const first = moveProof(diff);
  assert.deepEqual(testFailures(first), []);
  assert.equal(first.tests[1].moved, BODY.length);
  assert.deepEqual(moveProof(diff), first);
});

test("joins the navgrid import", () => {
  const head = ['import { describe, expect, it } from "vitest";', "", "// navgrid", "", "// setup"];
  const lines = [
    "import type {",
    "  Pathfinding3DOptions,",
    "  PathWaypoint3D,",
    "  Physics3DAPI,",
    '} from "../../../physics3d/src/types";',
  ];
  const joined =
    'import type { Pathfinding3DOptions, PathWaypoint3D, Physics3DAPI } from "../../src/types";';
  const body = ['describe("navgrid", () => {'];
  const diff = move(
    "packages/core/tests/integration-wasm/physics3d-navgrid.test.ts",
    [...head, ...lines, "", ...body],
    "packages/physics3d/tests/integration-wasm/physics3d-navgrid.test.ts",
    [...head, joined, "", ...body],
  );
  const proof = moveProof(diff);
  assert.deepEqual(testFailures(proof), []);
  assert.equal(proof.tests[1].moved, 3 + body.length);
});

test("happy joined import in a moved test", () => {
  // Given a moved test file with a five-line import, When it is joined, Then 0 failures
  // and the joined line is not a moved line.
  const lines = ["import type {", "  A,", "  B,", "  C,", '} from "../../../physics3d/src/types";'];
  const proof = moveProof(pair(lines, 'import type { A, B, C } from "../../src/types";'));
  assert.deepEqual(testFailures(proof), []);
  assert.equal(proof.tests[1].moved, BODY.length);
});

test("unhappy joined import, name changed", () => {
  // Given one accepted joined import and one with a name changed, Then the second shows.
  const proof = moveProof(
    `${accepted()}${pair(STATEMENT, 'import type { Alpha, Beta, Delta } from "../../src/types";')}`,
  );
  assert.deepEqual(
    keys(testFailures(proof)),
    [...refused(STATEMENT, 'import type { Alpha, Beta, Delta } from "../../src/types";')].sort(),
  );
  assert.ok(
    proof.tests.some((entry) =>
      entry.failures.some((item) => item.file === NEW && item.side === "added" && item.line === 1),
    ),
  );
});

test("refuses a name replaced", () => {
  refusal(STATEMENT, 'import type { Alpha, Beta, Delta } from "../../src/types";');
});

test("refuses a name dropped", () => {
  refusal(STATEMENT, 'import type { Alpha, Beta } from "../../src/types";');
});

test("refuses another order", () => {
  refusal(STATEMENT, 'import type { Beta, Alpha, Gamma } from "../../src/types";');
});

test("refuses a changed alias", () => {
  const statement = [
    "import {",
    "  Alpha,",
    "  Beta as B2,",
    '} from "../../../physics3d/src/types";',
  ];
  refusal(statement, 'import { Alpha, Beta as B3 } from "../../src/types";');
});

test("refuses the statement type dropped", () => {
  refusal(STATEMENT, 'import { Alpha, Beta, Gamma } from "../../src/types";');
});

test("refuses a name type dropped", () => {
  const statement = [
    "import {",
    "  type Alpha,",
    "  Beta,",
    '} from "../../../physics3d/src/types";',
  ];
  refusal(statement, 'import { Alpha, Beta } from "../../src/types";');
});

test("refuses another module", () => {
  refusal(STATEMENT, 'import type { Alpha, Beta, Gamma } from "../../src/other";');
});

test("refuses N fed by another file", () => {
  // The statement leaves X; the body of N comes from O.
  const X = "packages/core/tests/integration-wasm/x.test.ts";
  const diff = `${deleteFile(X, STATEMENT)}\n${deleteFile(OLD, BODY)}\n${addFile(NEW, [JOINED, "", ...BODY])}\n${accepted()}`;
  assertRefused(diff, refused(STATEMENT, JOINED, [X, NEW]));
});

test("refuses a file changed in place", () => {
  const keep = (rows) => rows.map((text) => ` ${text}`);
  const cut = (rows) => rows.map((text) => `-${text}`);
  // O is edited, not deleted: the statement and the body leave it, N is created.
  const edited = `${patchFile(OLD, [...cut(STATEMENT), "-", ...cut(BODY), ...keep(["const kept = 1;"])])}\n${addFile(NEW, [JOINED, "", ...BODY])}\n${accepted()}`;
  assertRefused(edited, refused(STATEMENT, JOINED));
  // N is edited, not created: it gains the joined line and the body, O is deleted.
  const grown = `${deleteFile(OLD, [...STATEMENT, "", ...BODY])}\n${patchFile(NEW, [`+${JOINED}`, "+", ...BODY.map((text) => `+${text}`), ...keep(["const kept = 1;"])])}\n${accepted()}`;
  assertRefused(grown, refused(STATEMENT, JOINED));
  // One file edited in place: the statement becomes the joined line.
  const inPlace = `${patchFile(NEW, [...cut(STATEMENT), `+${JOINED}`, ...keep(["const kept = 1;"])])}\n${accepted()}`;
  // The edit pairs the first removed line with the joined line, as before.
  assertRefused(
    inPlace,
    refused(STATEMENT, JOINED, [NEW, NEW]).filter(
      (key) => !key.endsWith("removed 1 import type {"),
    ),
  );
});

test("refuses a rename entry", () => {
  const rename = [
    `diff --git a/${OLD} b/${NEW}`,
    "similarity index 60%",
    `rename from ${OLD}`,
    `rename to ${NEW}`,
    `--- a/${OLD}`,
    `+++ b/${NEW}`,
    "@@ -1,9 +1,5 @@",
    ...STATEMENT.map((text) => `-${text}`),
    `+${JOINED}`,
    " ",
    ...BODY.map((text) => ` ${text}`),
  ].join("\n");
  // The `tests` entry of a rename shows the new path only: the head pairs with the joined line.
  const failures = testFailures(moveProof(`${rename}\n${accepted()}`));
  assert.deepEqual(keys(failures), [row(NEW, "added", 1, JOINED)]);
  assert.equal(failures[0]?.reason, "different-symbol");
});

test("uses a removed statement once", () => {
  const diff = move(OLD, [...STATEMENT, "", ...BODY], NEW, [JOINED, JOINED, "", ...BODY]);
  const proof = moveProof(`${diff}${accepted()}`);
  assert.deepEqual(keys(testFailures(proof)), [row(NEW, "added", 2, JOINED)]);
});

test("fails once on one more line", () => {
  const changed = BODY.with(1, "  expect(1).toBe(3);");
  const diff = move(OLD, [...STATEMENT, "", ...BODY], NEW, [JOINED, "", ...changed]);
  const proof = moveProof(`${diff}${accepted()}`);
  assert.deepEqual(keys(testFailures(proof)), [row(NEW, "added", 4, changed[1])]);
});

test("summary holds the refused row", () => {
  const files = ["packages/core/src/a/old.ts", "packages/physics3d/src/a/new.ts"];
  const okFiles = ["packages/core/src/a/ok-old.ts", "packages/physics3d/src/a/ok-new.ts"];
  const prodOk = OK_STATEMENT.with(3, '} from "../../../physics3d/src/ok";');
  const good = pair(prodOk, 'import { One, Two } from "../ok";', OK_BODY, okFiles);
  const bad = 'import type { Alpha, Beta, Delta } from "../types";';
  const proof = moveProof(`${pair(STATEMENT, bad, BODY, files)}${good}`);
  const rows = formatMoveSummary(proof).split("\n");
  assert.ok(rows.includes(`${files[1]} added 1 changed ${bad}`));
  assert.equal(
    rows.filter((text) => text.startsWith(okFiles[0]) || text.startsWith(okFiles[1])).length,
    0,
  );
});
