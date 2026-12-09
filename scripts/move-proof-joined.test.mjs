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

// Kind 3: a removed multi-line import S of a file F whose names the receiving files import.
// Production paths with `baseText`: case 10 (a) accepts the receiving import first.
const K_F = "packages/core/src/k3/former.ts";
const K_G = "packages/core/src/k3/other.ts";
const K_1 = "packages/physics3d/src/k3/one.ts";
const K_2 = "packages/physics3d/src/k3/two.ts";
const K_S = ["import type {", "  Alpha,", "  Beta,", "  Gamma,", '} from "@gwenjs/schema";'];
const K_IMPORT = 'import type { Alpha, Beta, Gamma } from "@gwenjs/schema";';
const K_ONE = ["export const one = 1;"];
const K_TWO = ["export const two = 2;"];
const K_KEEP = ["export const kept = 0;"];
const K_OK_S = ["import {", "  One,", "  Two,", '} from "@gwenjs/kit";'];
const K_OK_IMPORT = 'import { One, Two } from "@gwenjs/kit";';
const K_OK_BODY = ["export const ok = 1;"];

const cutRows = (rows) => rows.map((text) => `-${text}`);
const keepRows = (rows) => rows.map((text) => ` ${text}`);
// `file` is edited in place: the `-` rows leave it and `kept` stays.
const leaves = (file, rows, kept = K_KEEP) => patchFile(file, [...rows, ...keepRows(kept)]);
const leave = (file, gone) => leaves(file, cutRows(gone));
const arrive = (file, head, body) => addFile(file, [...[head].flat(), "", ...body]);
const baseOf = (file, statement, body) => ({
  [file]: `${[...statement, "", ...body, ...K_KEEP].join("\n")}\n`,
});
// One more removed statement that kind 3 accepts: the lines of a refused one are alone in a list.
const okDiff = () => [
  leave("packages/core/src/k3/ok.ts", [...K_OK_S, "", ...K_OK_BODY]),
  arrive("packages/physics3d/src/k3/ok.ts", K_OK_IMPORT, K_OK_BODY),
];
const okBase = () => baseOf("packages/core/src/k3/ok.ts", K_OK_S, K_OK_BODY);
const join = (parts) => `${parts.join("\n")}\n`;
const rowsOf = (rows, lines = rows.map((_, index) => index + 1), file = K_F) =>
  rows.map((text, index) => row(file, "removed", lines[index], text));
function k3Refuses(parts, base, expected) {
  const proof = moveProof(join([...parts, ...okDiff()]), { ...base, ...okBase() });
  assert.deepEqual(keys(proof.failures), expected.sort());
  return proof;
}
const k3Accepts = (parts, base, glue, moved) => {
  const proof = moveProof(join(parts), base);
  assert.deepEqual(proof.failures, []);
  assert.deepEqual([proof.pass, proof.edited, proof.glue, proof.moved], [true, 0, glue, moved]);
  return proof;
};
// F leaves S and `body`, `one` and `two` receive the names.
const k3Diff = (receivers, body = K_ONE) => [leave(K_F, [...K_S, "", ...body]), ...receivers];

test("kind 3 accepts one receiving module", () => {
  k3Accepts(k3Diff([arrive(K_1, K_IMPORT, K_ONE)]), baseOf(K_F, K_S, K_ONE), 1, 1);
});

test("kind 3 accepts two receiving modules", () => {
  const parts = k3Diff(
    [
      arrive(K_1, 'import type { Alpha, Beta } from "@gwenjs/schema";', K_ONE),
      arrive(K_2, 'import type { Gamma } from "@gwenjs/schema";', K_TWO),
    ],
    [...K_ONE, ...K_TWO],
  );
  k3Accepts(parts, baseOf(K_F, K_S, [...K_ONE, ...K_TWO]), 2, 2);
});

test("kind 3 accepts a head that twins another line", () => {
  // The form of #827: one receiving statement is made of twins of the head, two rows and the last
  // line of S, the other is a one-line import.
  const lines = [
    "import type {",
    "  GwenPlugin,",
    "  GwenErrorPayload,",
    "  GwenErrorTarget,",
    '} from "@gwenjs/schema";',
  ];
  const twins = [lines[0], lines[2], lines[3], lines[4]];
  const parts = [
    leave(K_F, [...lines, "", ...K_ONE, ...K_TWO]),
    arrive(K_1, twins, K_ONE),
    arrive(K_2, 'import type { GwenPlugin } from "@gwenjs/schema";', K_TWO),
  ];
  const proof = k3Accepts(parts, baseOf(K_F, lines, [...K_ONE, ...K_TWO]), 1, 6);
  assert.equal(formatMoveSummary(proof), "moved 6 glue 1 edited 0");
});

test("kind 3 accepts a kept alias", () => {
  const statement = ["import {", "  Alpha,", "  Beta as B,", '} from "@gwenjs/schema";'];
  const parts = [
    leave(K_F, [...statement, "", ...K_ONE]),
    arrive(K_1, 'import { Alpha, Beta as B } from "@gwenjs/schema";', K_ONE),
  ];
  k3Accepts(parts, baseOf(K_F, statement, K_ONE), 1, 1);
});

test("kind 3 accepts a path one folder deeper", () => {
  const statement = ["import type {", "  Alpha,", "  Beta,", '} from "../shared/types";'];
  const deep = "packages/core/src/k3/deep/one.ts";
  const parts = [
    leave(K_F, [...statement, "", ...K_ONE]),
    arrive(deep, 'import type { Alpha, Beta } from "../../shared/types";', K_ONE),
  ];
  k3Accepts(parts, baseOf(K_F, statement, K_ONE), 1, 1);
});

test("kind 3 accepts two statements in one file", () => {
  const parts = [
    leave(K_F, [...K_S, ...K_OK_S, "", ...K_ONE]),
    arrive(K_1, [K_IMPORT, K_OK_IMPORT], K_ONE),
  ];
  k3Accepts(parts, baseOf(K_F, [...K_S, ...K_OK_S], K_ONE), 2, 1);
});

test("kind 3 accepts the same on a 2nd call", () => {
  const diff = join(k3Diff([arrive(K_1, K_IMPORT, K_ONE)]));
  const first = moveProof(diff, baseOf(K_F, K_S, K_ONE));
  assert.deepEqual([first.pass, first.edited, first.glue, first.moved], [true, 0, 1, 1]);
  assert.deepEqual(moveProof(diff, baseOf(K_F, K_S, K_ONE)), first);
});

test("kind 3 refuses a name no file imports", () => {
  const parts = k3Diff([arrive(K_1, 'import type { Alpha, Beta } from "@gwenjs/schema";', K_ONE)]);
  k3Refuses(parts, baseOf(K_F, K_S, K_ONE), rowsOf(K_S));
});

test("kind 3 refuses a row kept in F", () => {
  const rows = [...cutRows(K_S.slice(0, 2)), ` ${K_S[2]}`, ...cutRows(K_S.slice(3)), "-"];
  const parts = [leaves(K_F, [...rows, ...cutRows(K_ONE)]), arrive(K_1, K_IMPORT, K_ONE)];
  const lines = [1, 2, 4, 5];
  k3Refuses(
    parts,
    baseOf(K_F, K_S, K_ONE),
    rowsOf(
      K_S.filter((_, i) => i !== 2),
      lines,
    ),
  );
});

test("kind 3 refuses a head kept in F", () => {
  const rows = [` ${K_S[0]}`, ...cutRows(K_S.slice(1)), "-", ...cutRows(K_ONE)];
  const parts = [leaves(K_F, rows), arrive(K_1, K_IMPORT, K_ONE)];
  k3Refuses(parts, baseOf(K_F, K_S, K_ONE), rowsOf(K_S.slice(1), [2, 3, 4, 5]));
});

test("kind 3 refuses a file fed by another file", () => {
  // `two` imports Gamma and receives from G only: G imports Gamma at its base, case 10 (a) accepts.
  const base = {
    ...baseOf(K_F, K_S, K_ONE),
    ...baseOf(K_G, ['import type { Gamma } from "@gwenjs/schema";'], K_TWO),
  };
  const parts = k3Diff([
    arrive(K_1, 'import type { Alpha, Beta } from "@gwenjs/schema";', K_ONE),
    leave(K_G, K_TWO),
    arrive(K_2, 'import type { Gamma } from "@gwenjs/schema";', K_TWO),
  ]);
  k3Refuses(parts, base, rowsOf(K_S));
});

test("kind 3 refuses a changed alias", () => {
  // `one` receives from F and from G. G imports `Alpha as Al` at its base, so case 10 (a) accepts
  // `one`, whose Alpha has an alias that S does not have.
  const base = {
    ...baseOf(K_F, K_S, K_ONE),
    ...baseOf(K_G, ['import type { Alpha as Al, Beta, Gamma } from "@gwenjs/schema";'], K_TWO),
  };
  const parts = k3Diff([
    arrive(K_1, 'import type { Alpha as Al, Beta, Gamma } from "@gwenjs/schema";', [
      ...K_ONE,
      ...K_TWO,
    ]),
    leave(K_G, K_TWO),
  ]);
  k3Refuses(parts, base, rowsOf(K_S));
});

test("kind 3 refuses another module", () => {
  // The receiving spec names F, which case 10 (a) accepts, while S names a package.
  const spec = 'import type { Alpha, Beta, Gamma } from "../../../core/src/k3/former";';
  k3Refuses(k3Diff([arrive(K_1, spec, K_ONE)]), baseOf(K_F, K_S, K_ONE), rowsOf(K_S));
});

test("kind 3 refuses import type received as import", () => {
  const spec = 'import { Alpha, Beta, Gamma } from "@gwenjs/schema";';
  k3Refuses(k3Diff([arrive(K_1, spec, K_ONE)]), baseOf(K_F, K_S, K_ONE), rowsOf(K_S));
});

test("kind 3 summary holds the refused rows", () => {
  const parts = k3Diff([arrive(K_1, 'import type { Alpha, Beta } from "@gwenjs/schema";', K_ONE)]);
  const proof = k3Refuses(parts, baseOf(K_F, K_S, K_ONE), rowsOf(K_S));
  const rows = formatMoveSummary(proof).split("\n");
  assert.equal(rows[0], "moved 2 glue 2 edited 5");
  for (const [index, text] of K_S.entries())
    assert.ok(rows.includes(`${K_F} removed ${index + 1} changed ${text}`));
  assert.equal(rows.filter((text) => text.includes("/ok.ts")).length, 0);
});

test("kind 3 lists the exact failures without the base text", () => {
  const diff = join(k3Diff([arrive(K_1, K_IMPORT, K_ONE)]));
  // The receiving import is not accepted without the base text: it fails, and so does S.
  assert.deepEqual(
    keys(moveProof(diff).failures),
    [...rowsOf(K_S), row(K_1, "added", 1, K_IMPORT)].sort(),
  );
  const proof = moveProof(diff, baseOf(K_F, K_S, K_ONE));
  assert.deepEqual([proof.pass, proof.edited], [true, 0]);
});

test("kind 3 fails once on one more line", () => {
  const extra = "export const extra = 1;";
  const parts = [...k3Diff([arrive(K_1, K_IMPORT, [...K_ONE, extra])]), ...okDiff()];
  const proof = moveProof(join(parts), { ...baseOf(K_F, K_S, K_ONE), ...okBase() });
  assert.deepEqual(keys(proof.failures), [row(K_1, "added", 4, extra)]);
});

test("kind 3 refuses a statement that another rule used", () => {
  // The last line of S is paired with an added path line (glue): S is not unused any more.
  const parts = k3Diff([arrive(K_1, [K_IMPORT, '} from "@gwenjs/other";'], K_ONE)]);
  k3Refuses(parts, baseOf(K_F, K_S, K_ONE), rowsOf(K_S.slice(0, 4)));
});

// Kind 3 on a removed ONE-LINE import: the names are split between two receiving modules.
const K_AB = 'import type { Alpha, Beta } from "@gwenjs/schema";';
const K_C = 'import type { Gamma } from "@gwenjs/schema";';
const K_BODY = [...K_ONE, ...K_TWO];
// F leaves the one-line import and `body`: the receivers take the names and the body.
const k1Diff = (receivers, body = K_BODY) => [leave(K_F, [K_IMPORT, "", ...body]), ...receivers];
const k1Base = (body = K_BODY) => baseOf(K_F, [K_IMPORT], body);
const k1Split = () => [arrive(K_1, K_AB, K_ONE), arrive(K_2, K_C, K_TWO)];
// The companion of every counter-case: one more split one-line import that kind 3 accepts.
const SP_F = "packages/core/src/k3/split.ts";
const SP_1 = "packages/physics3d/src/k3/split1.ts";
const SP_2 = "packages/physics3d/src/k3/split2.ts";
const SP_A = ["export const sa = 1;"];
const SP_B = ["export const sb = 2;"];
const splitDiff = () => [
  leave(SP_F, [K_OK_IMPORT, "", ...SP_A, ...SP_B]),
  arrive(SP_1, 'import { One } from "@gwenjs/kit";', SP_A),
  arrive(SP_2, 'import { Two } from "@gwenjs/kit";', SP_B),
];
const splitBase = () => baseOf(SP_F, [K_OK_IMPORT], [...SP_A, ...SP_B]);
const k1Row = row(K_F, "removed", 1, K_IMPORT);
function k1Refuses(parts, base, expected = [k1Row]) {
  const proof = moveProof(join([...parts, ...splitDiff()]), { ...base, ...splitBase() });
  assert.deepEqual(keys(proof.failures), [...expected].sort());
  return proof;
}

test("kind 3 accepts a one-line import split between two modules", () => {
  k3Accepts(k1Diff(k1Split()), k1Base(), 2, 2);
});

test("kind 3 accepts a one-line import in one multi-line receiving statement", () => {
  const parts = k1Diff([arrive(K_1, K_S, K_BODY)]);
  k3Accepts(parts, k1Base(), 5, 2);
});

test("kind 3 accepts a one-line import with a split alias", () => {
  const statement = 'import type { Alpha, Beta as B, Gamma } from "@gwenjs/schema";';
  const parts = [
    leave(K_F, [statement, "", ...K_BODY]),
    arrive(K_1, 'import type { Beta as B } from "@gwenjs/schema";', K_ONE),
    arrive(K_2, 'import type { Alpha, Gamma } from "@gwenjs/schema";', K_TWO),
  ];
  k3Accepts(parts, baseOf(K_F, [statement], K_BODY), 2, 2);
});

test("kind 3 accepts two split one-line statements in one file", () => {
  const parts = [
    leave(K_F, [K_IMPORT, K_OK_IMPORT, "", ...K_BODY]),
    arrive(K_1, [K_AB, 'import { One } from "@gwenjs/kit";'], K_ONE),
    arrive(K_2, [K_C, 'import { Two } from "@gwenjs/kit";'], K_TWO),
  ];
  k3Accepts(parts, baseOf(K_F, [K_IMPORT, K_OK_IMPORT], K_BODY), 4, 2);
});

test("kind 3 accepts a split one-line import on a 2nd call", () => {
  const diff = join(k1Diff(k1Split()));
  const first = moveProof(diff, k1Base());
  assert.deepEqual([first.pass, first.edited, first.glue, first.moved], [true, 0, 2, 2]);
  assert.deepEqual(moveProof(diff, k1Base()), first);
});

test("kind 3 refuses a split one-line import name no file imports", () => {
  const parts = k1Diff([
    arrive(K_1, 'import type { Alpha } from "@gwenjs/schema";', K_ONE),
    arrive(K_2, 'import type { Beta } from "@gwenjs/schema";', K_TWO),
  ]);
  k1Refuses(parts, k1Base());
});

test("kind 3 refuses a split one-line import file fed by another file", () => {
  // `two` imports Gamma and receives from G only: G imports Gamma at its base, case 10 (a) accepts.
  const base = { ...k1Base(), ...baseOf(K_G, [K_C], K_TWO) };
  const parts = [
    leave(K_F, [K_IMPORT, "", ...K_ONE]),
    arrive(K_1, K_AB, K_ONE),
    leave(K_G, K_TWO),
    arrive(K_2, K_C, K_TWO),
  ];
  k1Refuses(parts, base);
});

test("kind 3 refuses a split one-line import with a changed alias", () => {
  // `one` receives from F and from G. G imports `Alpha as Al` at its base, case 10 (a) accepts.
  const aliased = 'import type { Alpha as Al, Beta } from "@gwenjs/schema";';
  const three = ["export const three = 3;"];
  const base = {
    ...k1Base([...K_ONE, ...three]),
    ...baseOf(K_G, [aliased], K_TWO),
  };
  const parts = [
    leave(K_F, [K_IMPORT, "", ...K_ONE, ...three]),
    arrive(K_1, aliased, [...K_ONE, ...K_TWO]),
    leave(K_G, K_TWO),
    arrive(K_2, K_C, three),
  ];
  k1Refuses(parts, base);
});

test("kind 3 refuses a split one-line import from another module", () => {
  // The receiving spec names F, which case 10 (a) accepts, while S names a package.
  const other = 'import type { Alpha, Beta } from "../../../core/src/k3/former";';
  k1Refuses(k1Diff([arrive(K_1, other, K_ONE), arrive(K_2, K_C, K_TWO)]), k1Base());
});

test("kind 3 refuses a split one-line import type received as import", () => {
  const plain = 'import { Alpha, Beta } from "@gwenjs/schema";';
  k1Refuses(k1Diff([arrive(K_1, plain, K_ONE), arrive(K_2, K_C, K_TWO)]), k1Base());
});

test("kind 3 refuses a one-line import with no moved line", () => {
  // F is edited in place: no line moves, so no receiver is fed by F and nothing is accepted.
  const parts = [
    leave(K_F, [K_IMPORT]),
    patchFile(K_1, [`+${K_AB}`, ...keepRows(K_KEEP)]),
    patchFile(K_2, [`+${K_C}`, ...keepRows(K_KEEP)]),
  ];
  const base = { ...k1Base([]), ...baseOf(K_1, [], K_KEEP), ...baseOf(K_2, [], K_KEEP) };
  k1Refuses(parts, base, [k1Row, row(K_1, "added", 1, K_AB), row(K_2, "added", 1, K_C)]);
});
