import assert from "node:assert/strict";
import test from "node:test";
import { addFile, patchFile } from "./move-proof-fixtures.mjs";
import { formatMoveSummary, moveProof } from "./move-proof.mjs";

// Kind 1: an import of a moved declaration from a sibling created file. Kind 2: a side-effect
// import that keeps a moved `declare module` block reachable. No `baseText`, unless said.
const DIR = "packages/core/src/engine";
const F = `${DIR}/engine-types.ts`;
const G = `${DIR}/engine-other.ts`;
const D = `${DIR}/types/error-bus.ts`;
const C = `${DIR}/types/options.ts`;
const ALPHA_FILE = `${DIR}/types/alpha.ts`;
const BUS = "export interface EngineErrorBus { emit(): void }";
const OPTIONS = "export interface EngineOptions { bus: EngineErrorBus }";
const ALPHA = "export interface Alpha { a: number }";
const BETA = "export interface Beta { b: number }";
const IMPORT = 'import type { EngineErrorBus } from "./error-bus";';
const IMPORT_ALPHA = 'import type { Alpha } from "./alpha";';

const diffOf = (...parts) => `${parts.join("\n")}\n`;
// A hunk of `file`: a context line, the added lines, then the removed lines.
const cut = (file, removed, added = []) =>
  patchFile(file, [
    " export const keep = 1;",
    ...added.map((text) => `+${text}`),
    ...removed.map((text) => `-${text}`),
  ]);
const row = (file, side, line, text) => `${file} ${side} ${line} ${text}`;
const keys = (failures) =>
  failures.map((item) => row(item.file, item.side, item.line, item.text)).sort();
function refuses(diff, expected) {
  const proof = moveProof(diff);
  assert.deepEqual(keys(proof.failures), [...expected].sort());
  assert.equal(proof.pass, false);
  assert.equal(proof.edited, expected.length);
  const summary = formatMoveSummary(proof).split("\n");
  assert.equal(summary.length, expected.length + 1);
  return proof;
}
function accepts(diff, glue, moved, baseText) {
  const proof = moveProof(diff, baseText);
  assert.deepEqual(proof.failures, []);
  assert.deepEqual([proof.pass, proof.edited, proof.glue, proof.moved], [true, 0, glue, moved]);
  assert.deepEqual(moveProof(diff, baseText), proof);
  return proof;
}

// Kind 1: F loses BUS and OPTIONS, D = error-bus.ts receives BUS, C = options.ts OPTIONS.
const k1 = (imports, { d = [BUS], gone = [BUS, OPTIONS] } = {}) =>
  diffOf(cut(F, gone), addFile(D, d), addFile(C, [...imports, OPTIONS]));
// The accepted import next to a refused one, and the line of the refused one in C.
const next = (refused) => k1([IMPORT, refused]);
const REFUSED_AT = row(C, "added", 2, "");
const refusedRow = (text) => REFUSED_AT + text;

test("happy split a TypeScript file", () => {
  // Given two created modules of one split, C imports a moved interface of D, Then glue 1.
  const proof = accepts(k1(['import { EngineErrorBus } from "./error-bus";']), 1, 2);
  assert.equal(formatMoveSummary(proof), "moved 2 glue 1 edited 0");
});

test("k1 accepts import type of a sibling", () => {
  accepts(k1([IMPORT]), 1, 2);
});

test("k1 accepts two names on rows", () => {
  const lines = ["import type {", "  EngineErrorBus,", "  Alpha,", '} from "./error-bus";'];
  accepts(k1(lines, { d: [BUS, ALPHA], gone: [BUS, ALPHA, OPTIONS] }), 4, 3);
});

test("k1 accepts two splits in one diff", () => {
  const other = [
    cut(G, [BETA, "export const two = 2;"]),
    addFile(`${DIR}/types/beta.ts`, [BETA]),
    addFile(`${DIR}/types/two.ts`, ['import { Beta } from "./beta";', "export const two = 2;"]),
  ];
  accepts(`${k1([IMPORT])}${diffOf(...other)}`, 2, 4);
});

test("unhappy name that did not move", () => {
  // The name is declared nowhere: one failure, the refused import.
  const text = 'import type { Gone } from "./error-bus";';
  refuses(next(text), [refusedRow(text)]);
});

test("k1 refuses a mixed name list", () => {
  // One name moved into D, one did not: each name must be a moved declaration, so the line fails.
  const text = 'import type { EngineErrorBus, Gone } from "./error-bus";';
  refuses(next(text), [refusedRow(text)]);
});

test("k1 refuses a new-code name", () => {
  const fresh = "export type Fresh = string;";
  const text = 'import type { Fresh } from "./error-bus";';
  const diff = k1([IMPORT, text], { d: [BUS, fresh] });
  refuses(diff, [row(D, "added", 2, fresh), refusedRow(text)]);
});

test("k1 refuses a bad path", () => {
  // The path resolves to a file that the diff does not create, though it receives from F.
  const old = `${DIR}/types/existing.ts`;
  const text = 'import type { Beta } from "./existing";';
  const diff = diffOf(
    cut(F, [BUS, OPTIONS, BETA]),
    addFile(D, [BUS]),
    addFile(C, [IMPORT, text, OPTIONS]),
    patchFile(old, [" export const keep = 1;", `+${BETA}`]),
  );
  refuses(diff, [refusedRow(text)]);
});

test("k1 refuses a package name", () => {
  const text = 'import type { EngineErrorBus } from "@gwenjs/schema";';
  refuses(next(text), [refusedRow(text)]);
});

test("k1 refuses an alias", () => {
  const text = 'import type { EngineErrorBus as Bus } from "./error-bus";';
  refuses(next(text), [refusedRow(text)]);
});

test("k1 refuses an inline type word", () => {
  const text = 'import { type EngineErrorBus } from "./error-bus";';
  refuses(next(text), [refusedRow(text)]);
});

test("k1 refuses an uncreated C", () => {
  // The file receives a moved line from F but the diff does not create it.
  const old = `${DIR}/types/existing.ts`;
  const diff = diffOf(
    cut(F, [BUS, OPTIONS, ALPHA]),
    addFile(D, [BUS]),
    addFile(C, [IMPORT, OPTIONS]),
    patchFile(old, [" export const keep = 1;", `+${IMPORT}`, `+${ALPHA}`]),
  );
  refuses(diff, [row(old, "added", 2, IMPORT)]);
});

test("k1 refuses D fed by another F", () => {
  // D receives from G only, ALPHA_FILE from F: the first import fails, the second passes.
  const diff = diffOf(
    cut(F, [ALPHA, OPTIONS]),
    cut(G, [BUS]),
    addFile(D, [BUS]),
    addFile(ALPHA_FILE, [ALPHA]),
    addFile(C, [IMPORT_ALPHA, IMPORT, OPTIONS]),
  );
  refuses(diff, [row(C, "added", 2, IMPORT)]);
});

test("k1 keeps visibility-widened", () => {
  // F declares BUS without export: D gains it. The widened line fails, so does its import.
  const bare = "interface EngineErrorBus { emit(): void }";
  const diff = diffOf(
    cut(F, [bare, ALPHA, OPTIONS]),
    addFile(D, [BUS]),
    addFile(ALPHA_FILE, [ALPHA]),
    addFile(C, [IMPORT_ALPHA, IMPORT, OPTIONS]),
  );
  const proof = refuses(diff, [row(D, "added", 1, BUS), row(C, "added", 2, IMPORT)]);
  assert.equal(proof.failures.find((item) => item.file === D)?.reason, "visibility-widened");
});

// Kind 2: F loses BLOCK to S = services.ts and adds SIDE.
const BLOCK = ['declare module "@gwenjs/schema" {', "  interface GwenProvides { a: number }", "}"];
const S = `${DIR}/types/services.ts`;
const SIDE = 'import "./types/services";';
const k2 = (extra = [], refused = [], gone = []) =>
  diffOf(cut(F, [...BLOCK, ...gone], [SIDE, ...refused]), addFile(S, BLOCK), ...extra);
const at = (text) => row(F, "added", 3, text);
const block = (name) => [
  `declare module "@gwenjs/${name}" {`,
  `  interface ${name} { a: number }`,
  "}",
];

test("k2 accepts the declare module import", () => {
  const proof = accepts(k2(), 1, 3);
  assert.equal(formatMoveSummary(proof), "moved 3 glue 1 edited 0");
});

test("k2 accepts a block moved to an old file", () => {
  const rows = [" export const a = 1;", ...BLOCK.map((text) => `+${text}`)];
  accepts(diffOf(cut(F, BLOCK, [SIDE]), patchFile(S, rows)), 1, 3);
});

test("k2 refuses a target without declare module", () => {
  const text = 'import "./types/plain";';
  const plain = addFile(`${DIR}/types/plain.ts`, ["export const plain = 1;"]);
  refuses(k2([plain], [text], ["export const plain = 1;"]), [at(text)]);
});

test("k2 refuses a new declare module", () => {
  const text = 'import "./types/fresh";';
  const fresh = addFile(`${DIR}/types/fresh.ts`, block("fresh"));
  const lines = block("fresh").map((item, index) =>
    row(`${DIR}/types/fresh.ts`, "added", index + 1, item),
  );
  refuses(k2([fresh], [text]), [at(text), ...lines]);
});

test("k2 refuses another former file", () => {
  const text = 'import "./types/other";';
  const other = addFile(`${DIR}/types/other.ts`, block("other"));
  refuses(diffOf(cut(F, BLOCK, [SIDE, text]), cut(G, block("other")), addFile(S, BLOCK), other), [
    at(text),
  ]);
});

test("k2 refuses a package name", () => {
  const text = 'import "@gwenjs/schema";';
  refuses(k2([], [text]), [at(text)]);
});

test("k2 refuses a second import", () => {
  refuses(k2([], [SIDE]), [at(SIDE)]);
});

test("k2 refuses declare global", () => {
  const text = 'import "./types/global";';
  const lines = ["declare global {", "  interface Window { gwen: number }", "}"];
  const global = addFile(`${DIR}/types/global.ts`, lines);
  refuses(diffOf(cut(F, [...BLOCK, ...lines], [SIDE, text]), addFile(S, BLOCK), global), [
    at(text),
  ]);
});

// The reduced split of #827: the six lines quoted in #868 (comment 7551666168) and the lines
// they need. The five other lines of kind 1 were not read and are not invented.
const SCHEMA = [
  "import type {",
  "  GwenPlugin,",
  "  GwenEngineBase,",
  "  GwenErrorBusBase,",
  "  GwenEngineState,",
  "  GwenErrorPayload,",
  "  GwenErrorTarget,",
  '} from "@gwenjs/schema";',
];
const LOGGER = 'import type { IGwenLogger } from "@gwenjs/schema";';
const ENGINE = "export interface GwenEngine { bus: EngineErrorBus }";
const REAL_BLOCK = [
  'declare module "@gwenjs/schema" {',
  "  interface GwenProvides { services: ServiceMap }",
  "}",
];
const ENGINE_FILE = `${DIR}/types/engine.ts`;
const REAL = (extra = []) =>
  diffOf(
    cut(F, [...SCHEMA, BUS, ENGINE, OPTIONS, ...REAL_BLOCK], ['import "./types/services";']),
    addFile(D, [BUS]),
    addFile(ENGINE_FILE, [
      'import type { GwenPlugin, GwenEngineBase, GwenErrorBusBase, GwenEngineState } from "@gwenjs/schema";',
      ...extra,
      IMPORT,
      ENGINE,
    ]),
    addFile(C, [SCHEMA[0], SCHEMA[5], SCHEMA[6], SCHEMA[7], IMPORT, OPTIONS]),
    addFile(S, REAL_BLOCK),
  );
const REAL_BASE = {
  [F]: [LOGGER, ...SCHEMA, "export const keep = 1;", BUS, ENGINE, OPTIONS, ...REAL_BLOCK, ""].join(
    "\n",
  ),
};

test("reduced 827 split passes", () => {
  const proof = moveProof(REAL(), REAL_BASE);
  assert.deepEqual(proof.failures, []);
  assert.deepEqual([proof.pass, proof.edited], [true, 0]);
  assert.equal(proof.glue, 4);
});

test("reduced 827 split plus case 10 a", () => {
  const proof = moveProof(REAL([LOGGER]), REAL_BASE);
  assert.deepEqual(proof.failures, []);
  assert.deepEqual([proof.pass, proof.edited], [true, 0]);
  assert.equal(proof.glue, 5);
});

test("k1 and k2 fail once on a changed line", () => {
  const extra = "export const extra = 1;";
  const split = (lines) =>
    diffOf(
      cut(F, [BUS, OPTIONS, ...BLOCK], [SIDE]),
      addFile(D, [BUS]),
      addFile(C, [IMPORT, OPTIONS, ...lines]),
      addFile(S, BLOCK),
    );
  accepts(split([]), 2, 5);
  refuses(split([extra]), [row(C, "added", 3, extra)]);
});
