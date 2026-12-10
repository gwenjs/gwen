import assert from "node:assert/strict";
import test from "node:test";
import { addFile, move, patchFile } from "./move-proof-fixtures.mjs";
import { moveProof } from "./move-proof.mjs";
import { specifierFiles } from "./move-proof-syntax.mjs";

const rows = (sign, lines) => lines.map((line) => `${sign}${line}`);
const diffOf = (...parts) => `${parts.join("\n")}\n`;
const failure = (file, line, text, reason = "changed") => ({
  file,
  side: "added",
  line,
  text,
  reason,
});

// A1: the table of twins. `.ts` keeps its own path.
const TWINS = [
  { js: ".js", twin: ".ts" },
  { js: ".js", twin: ".tsx" },
  { js: ".jsx", twin: ".tsx" },
  { js: ".mjs", twin: ".mts" },
  { js: ".cjs", twin: ".cts" },
];

// `src/x<twin>` moves to `src/sub/x<twin>` and leaves a one-line re-export at the old path;
// `src/imp.ts` repoints its import. `home` is the file the re-export names ("x" by default),
// `ext` the specifier extension, `moveTo` where the declaration really goes.
function twinDiff({ twin, ext, home = `src/sub/x${twin}`, moveTo = `src/sub/x${twin}` }) {
  const decl = "export function X() {}";
  const reexport = `export { X } from "./sub/x${ext}";`;
  const parts = [
    move(`src/x${twin}`, [decl], moveTo, [decl]).trimEnd(),
    patchFile(`src/x${twin}`, [`+${reexport}`]),
    patchFile("src/imp.ts", [
      `-import { X } from "./x${ext}";`,
      `+import { X } from "./sub/x${ext}";`,
    ]),
  ];
  return { diff: diffOf(...parts), home, reexport, old: `src/x${twin}` };
}

test("js specifier resolves to its TypeScript twin", () => {
  assert.deepEqual(specifierFiles("src/a.ts", "./x.js"), ["src/x.js", "src/x.ts", "src/x.tsx"]);
  assert.deepEqual(specifierFiles("src/a.ts", "./x.jsx"), ["src/x.jsx", "src/x.tsx"]);
  assert.deepEqual(specifierFiles("src/a.ts", "./x.mjs"), ["src/x.mjs", "src/x.mts"]);
  assert.deepEqual(specifierFiles("src/a.ts", "./x.cjs"), ["src/x.cjs", "src/x.cts"]);
  assert.deepEqual(specifierFiles("src/a.ts", "./x.ts"), ["src/x.ts"]);
  for (const { js, twin } of TWINS) {
    const { diff } = twinDiff({ twin, ext: js });
    const proof = moveProof(diff);
    assert.deepEqual(proof.failures, [], `${js} -> ${twin}`);
    assert.equal(proof.pass, true, `${js} -> ${twin}`);
    assert.equal(proof.edited, 0, `${js} -> ${twin}`);
  }
  // No twin beyond the table: `x.d.ts` and `x.mts` do not answer `./x.js`.
  const import_ = (ext) => failure("src/imp.ts", 1, `import { X } from "./sub/x${ext}";`);
  for (const wrong of [".d.ts", ".mts"]) {
    const decl = "export function X() {}";
    const diff = diffOf(
      move("src/x.ts", [decl], `src/sub/x${wrong}`, [decl]).trimEnd(),
      patchFile("src/x.ts", ['+export { X } from "./sub/x.js";']),
      patchFile("src/imp.ts", ['-import { X } from "./x.js";', '+import { X } from "./sub/x.js";']),
    );
    const proof = moveProof(diff);
    assert.deepEqual(
      proof.failures,
      [import_(".js"), failure("src/x.ts", 1, 'export { X } from "./sub/x.js";')],
      wrong,
    );
  }
  // A home that received no moved line: the declaration went to `src/other.ts`.
  const none = twinDiff({ twin: ".ts", ext: ".js", moveTo: "src/other.ts" });
  assert.deepEqual(moveProof(none.diff).failures, [
    import_(".js"),
    failure("src/x.ts", 1, none.reexport),
  ]);
});

// A2: `src/x.ts` and `src/types.ts` both move to `src/sub/`. The base block of `src/x.ts`
// moves unchanged into the home. Git sorts the paths: the home `src/sub/x.ts` comes first.
const BLOCK = ["export type {", "  A,", "  B,", '} from "./types.js";'];
const IMPORT = ["import type {", "  A,", "  B,", '} from "./types.js";'];
const TYPES = ["export interface A {}", "export interface B {}"];
const ONE = 'export type { A, B } from "./sub/x.js";';
const SHIM = ["export type {", "  A,", "  B,", '} from "./sub/x.js";'];

// The home holds `home`, the old path leaves `base` for `after`.
const blockDiff = ({ base = BLOCK, home = BLOCK, after = [ONE] } = {}) =>
  diffOf(
    addFile("src/sub/x.ts", home),
    move("src/types.ts", TYPES, "src/sub/types.ts", TYPES).trimEnd(),
    patchFile("src/x.ts", [...rows("-", base), ...rows("+", after)]),
  );

test("re-export statement moved with its file is accepted at the old path", () => {
  // The old path collapses to one line: moved 4 (home) + 2 (types), the line is glue.
  const collapsed = moveProof(blockDiff());
  assert.deepEqual(collapsed.failures, []);
  assert.equal(collapsed.pass, true);
  assert.equal(collapsed.edited, 0);
  assert.equal(collapsed.moved, 6);
  assert.equal(collapsed.glue, 1);
  // The old path keeps the same block, fully re-added: the 4 rows are glue.
  const shim = moveProof(blockDiff({ after: SHIM }));
  assert.deepEqual(shim.failures, []);
  assert.equal(shim.edited, 0);
  assert.equal(shim.moved, 6);
  assert.equal(shim.glue, 4);
  // The one-line form of the base.
  const oneBase = 'export type { A, B } from "./types.js";';
  const oneLine = moveProof(blockDiff({ base: [oneBase], home: [oneBase] }));
  assert.deepEqual(oneLine.failures, []);
  assert.equal(oneLine.edited, 0);
  // Counters: each leaves the old-path statement refused.
  const name = (reexport) => failure("src/x.ts", 1, reexport);
  const added = 'export type { A, B, C } from "./sub/x.js";';
  const renamed = 'export type { A, C } from "./sub/x.js";';
  assert.deepEqual(moveProof(blockDiff({ after: [added] })).failures, [name(added)], "name added");
  assert.deepEqual(moveProof(blockDiff({ after: [renamed] })).failures, [name(renamed)], "renamed");
  const dropped = ["export type {", "  A,", '} from "./types.js";'];
  assert.deepEqual(
    moveProof(blockDiff({ home: dropped })).failures,
    [{ ...name(ONE), reason: "different-symbol" }],
    "home drops B",
  );
  const reordered = ["export type {", "  B,", "  A,", '} from "./types.js";'];
  assert.deepEqual(moveProof(blockDiff({ home: reordered })).failures, [name(ONE)], "reordered");
  const imported = moveProof(blockDiff({ base: IMPORT }));
  assert.deepEqual(
    imported.failures,
    [{ ...name(ONE), reason: "different-symbol" }, failure("src/sub/x.ts", 1, "export type {")],
    "base only imports",
  );
});
