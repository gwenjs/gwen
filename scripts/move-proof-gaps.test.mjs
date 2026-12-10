import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { addFile, commitFiles, git, initRepo, patchFile } from "./move-proof-fixtures.mjs";
import { parseDiff } from "./move-proof-diff.mjs";
import { moveProof } from "./move-proof.mjs";

const diffOf = (...parts) => `${parts.join("\n")}\n`;
const rows = (sign, lines) => lines.map((line) => `${sign}${line}`);
const failedAt = (proof, file, text) =>
  proof.failures.some((item) => item.file === file && item.text === text);

// A diff made by git between a base commit and a head commit. `base` and `head` map a path to its
// lines, `gone` lists the paths the head deletes, `context` is the `-U` value. The repo is removed.
function gitDiff({ base, head, gone = [], context = 3 }) {
  const dir = initRepo("move-proof-gaps-");
  try {
    commitFiles(dir, base, "base");
    for (const path of gone) git(dir, ["rm", "-q", path]);
    commitFiles(dir, head, "head");
    return `${git(dir, ["diff", "--no-renames", `-U${context}`, "HEAD~1", "HEAD"])}\n`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A1: `src/x.ts` holds a re-export block that moves whole to `src/sub/x.ts` (git sorts the home
// first) and stays at the old path as a shim of the same names in another order and a new tail.
// The two orders make git keep some name rows of the shim as context rows of its hunk.
const NAMES = ["C", "A", "E", "B", "D"];
const block = (names, tail = "./types.js") => [
  "export type {",
  ...names.map((name) => `  ${name},`),
  `} from "${tail}";`,
];
const TYPES = ["export interface A {}", "export interface B {}"];

function shimDiff({ home = NAMES, base = NAMES } = {}) {
  return gitDiff({
    base: { "src/x.ts": block(base), "src/types.ts": TYPES },
    head: {
      "src/sub/x.ts": block(home),
      "src/x.ts": block([...NAMES].sort(), "./sub/x.js"),
      "src/sub/types.ts": TYPES,
    },
    gone: ["src/types.ts"],
  });
}

test("a re-export block kept as shim context is moved whole and a reordered block stays refused", () => {
  const diff = shimDiff();
  const proof = moveProof(diff);
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.edited, 0);
  // The fixture is only worth its name if git kept a row of the shim as context.
  const context = parseDiff(diff).context ?? [];
  assert.ok(
    context.some((row) => row.file === "src/x.ts" && /^ {2}[A-E],$/.test(row.text)),
    `no shim row is context in:\n${diff}`,
  );
  // Counters: a home block with two rows swapped, or a name dropped, stays refused.
  const swapped = moveProof(shimDiff({ home: ["C", "A", "B", "E", "D"] }));
  assert.equal(swapped.pass, false, "two rows swapped");
  assert.ok(swapped.failures.some((item) => item.file === "src/sub/x.ts"));
  const dropped = moveProof(shimDiff({ home: ["C", "A", "E", "B"] }));
  assert.equal(dropped.pass, false, "a name dropped");
  assert.ok(dropped.failures.some((item) => item.file === "src/sub/x.ts"));
  // The real shape: an `export` block and an `import` block of the same names. Git keeps a row of
  // the import block as context although the export block is the one that stays as a shim.
  const names = ["CoreVariant", "WasmEntityId", "GwenCoreWasm", "WasmEngineBase", "WasmEngine"];
  const more = ["InitWasmOptions", "WasmBridge"];
  const twice = [
    ...block([...names, ...more]),
    "",
    ...block([...names, "GlueFactory", "GlueInstance", ...more]).map((row) =>
      row.replace(/^export/, "import"),
    ),
  ];
  const both = gitDiff({
    base: { "src/x.ts": twice, "src/types.ts": TYPES },
    head: {
      "src/sub/x.ts": twice,
      "src/x.ts": block([...names, ...more].sort(), "./sub/x.js"),
      "src/sub/types.ts": TYPES,
    },
    gone: ["src/types.ts"],
  });
  const importRow = (parseDiff(both).context ?? []).some((row) => row.text === "  WasmEngine,");
  assert.ok(importRow, `the import block keeps no context row in:\n${both}`);
  const twin = moveProof(both);
  assert.deepEqual(twin.failures, []);
  assert.equal(twin.pass, true);
  // Two equal blocks at the old path. The home block pairs with the block whose old tail moved:
  // a block kept whole as context (tail included) is not its twin, or the removed block is left.
  const pair = block(["A", "B"]);
  const kept = gitDiff({
    base: { "src/x.ts": [...pair, "", ...pair] },
    head: { "src/x.ts": pair, "src/sub/x.ts": pair },
    context: 20,
  });
  const whole = parseDiff(kept).context ?? [];
  assert.ok(whole.some((row) => row.text === pair[3]), "a block keeps its tail as context");
  const tailKept = moveProof(kept);
  assert.deepEqual(tailKept.failures, []);
  assert.equal(tailKept.pass, true);
  // Two equal home blocks and two equal base blocks, one kept in part as context: each base block
  // is the twin of one home block, once, or the second home block shares the context rows.
  const copies = gitDiff({
    base: { "src/x.ts": [...pair, "", ...pair] },
    head: { "src/x.ts": block(["A", "B"], "./h1.js"), "src/h1.ts": pair, "src/h2.ts": pair },
    context: 20,
  });
  const claimed = moveProof(copies);
  assert.deepEqual(claimed.failures, []);
  assert.equal(claimed.pass, true);
  // A context row of a file with no moved statement does not pair with an equal added line.
  const copied = moveProof(
    diffOf(
      patchFile("src/other.ts", [" export const a = 1;", "   A,", "-  Z,", "+  Y,"]),
      addFile("src/copy.ts", ["  A,"]),
    ),
  );
  assert.ok(failedAt(copied, "src/copy.ts", "  A,"), "a copied line stays refused");
});

// A2 to A4: `src/e/w.ts` loses `f` and the re-export of `Bridge` to the created `src/h/w.ts`
// and keeps `keep`. `Err` is declared by a moved line.
const BRIDGE = 'export type { Bridge } from "./types.js";';
const ERR = "export class Err {}";
const FN = "export function f() {}";
const moveW = (...lost) => [
  patchFile("src/e/w.ts", [...rows("-", lost), " export const keep = 1;"]),
  addFile("src/h/w.ts", lost),
];

test("case 6 swaps the path for a name the home re-exports with an inline type modifier", () => {
  const swap = (names, to = "./h/w") =>
    diffOf(
      ...moveW(BRIDGE, FN),
      patchFile("src/use.ts", [
        '-import { f, type Bridge } from "./e/w";',
        `+import { ${names} } from "${to}";`,
      ]),
    );
  const proof = moveProof(swap("f, type Bridge"));
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.edited, 0);
  const row = (names, to) =>
    failedAt(
      moveProof(swap(names, to)),
      "src/use.ts",
      `import { ${names} } from "${to ?? "./h/w"}";`,
    );
  assert.ok(row("f, type Other"), "a name the home does not export");
  assert.ok(row("f, type Bridge", "./h/z"), "a file with no moved line");
  assert.ok(row("f, Bridge"), "the type modifier is not stripped from the text");
});

test("case 6 swaps the path of an export-from row for declared or re-exported names", () => {
  const swap = (
    names,
    row = `export { ${names} } from "./h/w";`,
    old = 'export { Err, Bridge } from "./e/w";',
  ) => diffOf(...moveW(BRIDGE, ERR), patchFile("src/idx.ts", [`-${old}`, `+${row}`]));
  const ok = moveProof(swap("Err, Bridge"));
  assert.deepEqual(ok.failures, []);
  assert.equal(ok.pass, true);
  assert.equal(ok.edited, 0);
  const typed = moveProof(
    swap(
      "",
      'export type { Err, Bridge } from "./h/w";',
      'export type { Err, Bridge } from "./e/w";',
    ),
  );
  assert.deepEqual(typed.failures, []);
  const row = 'export { Err, Ghost } from "./h/w";';
  const ghost = moveProof(swap("", row, 'export { Err, Ghost } from "./e/w";'));
  assert.ok(failedAt(ghost, "src/idx.ts", row), "an undeclared name");
  // The reading is local: `export` to `export type` stays changed in a file that touches a move.
  const kind = 'export type { Err } from "./h/w";';
  const touching = diffOf(
    ...moveW(BRIDGE, ERR),
    patchFile("src/other.ts", ["-export const z = 1;"]),
    patchFile("src/idx.ts", ['-export { Err } from "./e/w";', `+${kind}`, "+export const z = 1;"]),
  );
  assert.ok(failedAt(moveProof(touching), "src/idx.ts", kind), "export to export type");
});

// A4: the tail of a multi-line export-from, its head outside the hunk, read from the base text.
test("case 6 swaps the tail of a multi-line export-from read from the base text", () => {
  const statement = (names, tail) => [
    "export {",
    ...names.map((name) => `  ${name},`),
    `} from "${tail}";`,
  ];
  const run = (names, tail = "./h/c") => {
    const old = {
      "src/e/c.ts": [ERR, BRIDGE, "export const keep = 1;"],
      "src/x.ts": statement(names, "./e/c"),
    };
    const diff = gitDiff({
      base: old,
      head: {
        "src/e/c.ts": ["export const keep = 1;"],
        "src/h/c.ts": [ERR, BRIDGE],
        "src/x.ts": statement(names, tail),
      },
      context: 1,
    });
    const text = Object.fromEntries(
      Object.entries(old).map(([file, lines]) => [file, `${lines.join("\n")}\n`]),
    );
    return { diff, text };
  };
  const tail = '} from "./h/c";';
  const ok = run(["Err", "Bridge"]);
  assert.ok(!ok.diff.includes("+export {"), "the head is outside the hunk");
  const proof = moveProof(ok.diff, ok.text);
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.edited, 0);
  assert.ok(failedAt(moveProof(ok.diff), "src/x.ts", tail), "without baseText");
  // The same tail of a multi-line import, and a file sorted before the home of a moved line whose
  // own changed tail must not take the removed tail of the file.
  const imported = (file, word, dep) => {
    const rowsOf = (to) => [`${word} {`, "  Err,", "  Bridge,", `} from "${to}";`];
    const old = {
      "src/e/c.ts": [ERR, BRIDGE, "import {", "  Dep,", '} from "./dep.js";', "export const keep = 1;"],
      [file]: rowsOf("./e/c"),
    };
    const head = {
      "src/e/c.ts": ["export const keep = 1;"],
      "src/h/c.ts": [ERR, BRIDGE, "import {", "  Dep,", '} from "../e/dep.js";'],
      [file]: rowsOf(dep),
    };
    const diff = gitDiff({ base: old, head, context: 1 });
    const text = Object.fromEntries(Object.entries(old).map(([f, l]) => [f, `${l.join("\n")}\n`]));
    return moveProof(diff, text);
  };
  assert.deepEqual(imported("src/a.ts", "export", "./h/c").failures, [], "a stolen tail");
  assert.deepEqual(imported("src/x.ts", "import", "./h/c").failures, [], "an import tail");
  const ghost = run(["Err", "Bridge", "Ghost"]);
  assert.ok(failedAt(moveProof(ghost.diff, ghost.text), "src/x.ts", tail), "an undeclared name");
  const away = run(["Err", "Bridge"], "./h/z");
  assert.ok(
    failedAt(moveProof(away.diff, away.text), "src/x.ts", '} from "./h/z";'),
    "no moved line",
  );
});
