import assert from "node:assert/strict";
import test from "node:test";
import { addFile, deleteFile, patchFile } from "./move-proof-fixtures.mjs";
import { baseTextOf, formatMoveSummary, moveProof } from "./move-proof.mjs";

const CAST = "scripts/oxlint/cast-exemptions.json";
const BOUNDARY_A = "const a = raw as A; // boundary: wasm";
const BOUNDARY_B = "const b = raw as B; // boundary: abi";
const BOUNDARY_C = "const c = raw as C; // boundary: abi";
const entry = (path) => `        "${path}",`;
const diffOf = (...parts) => `${parts.join("\n")}\n`;
const failure = (file, line, text, side = "added") => ({
  file,
  side,
  line,
  text,
  reason: "changed",
});
const castRows = (...rows) => patchFile(CAST, [" [", ...rows, " ]"]);

test("case 9 accepts an added exemption path", () => {
  const diff = diffOf(
    patchFile("a.ts", [`-${BOUNDARY_A}`, `-${BOUNDARY_B}`]),
    addFile("b.ts", [BOUNDARY_A]),
    addFile("c.ts", [BOUNDARY_B]),
    castRows(`+${entry("b.ts")}`, `+${entry("c.ts")}`),
  );
  const proof = moveProof(diff);
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.moved, 2);
  assert.equal(proof.glue, 2);
  assert.equal(proof.edited, 0);
});

test("case 9 accepts a removed exemption path", () => {
  const deleted = diffOf(
    deleteFile("a.ts", [BOUNDARY_A]),
    addFile("b.ts", [BOUNDARY_A]),
    castRows(`-${entry("a.ts")}`),
  );
  const gone = moveProof(deleted);
  assert.deepEqual(gone.failures, []);
  assert.equal(gone.pass, true);
  const emptied = diffOf(
    patchFile("a.ts", [" export const keep = 1;", `-${BOUNDARY_A}`, `-${BOUNDARY_B}`]),
    addFile("b.ts", [BOUNDARY_A, BOUNDARY_B]),
    castRows(`-${entry("a.ts")}`),
  );
  const baseText = { "a.ts": ["export const keep = 1;", BOUNDARY_A, BOUNDARY_B, ""].join("\n") };
  const out = moveProof(emptied, baseText);
  assert.deepEqual(out.failures, []);
  assert.equal(out.pass, true);
  assert.equal(out.moved, 2);
  assert.equal(out.edited, 0);
});

test("case 9 guards leave one failure each", () => {
  const none = diffOf(
    patchFile("a.ts", [`-${BOUNDARY_A}`]),
    addFile("b.ts", [BOUNDARY_A]),
    castRows(`+${entry("b.ts")}`, `+${entry("c.ts")}`),
  );
  const first = moveProof(none);
  assert.deepEqual(first.failures, [failure(CAST, 3, entry("c.ts"))]);
  assert.ok(formatMoveSummary(first).includes(`${CAST} added 3 changed ${entry("c.ts")}`));
  const keeps = diffOf(
    patchFile("a.ts", [" export const keep = 1;", `-${BOUNDARY_A}`]),
    addFile("b.ts", [BOUNDARY_A]),
    deleteFile("d.ts", [BOUNDARY_C]),
    addFile("e.ts", [BOUNDARY_C]),
    castRows(`-${entry("a.ts")}`, `-${entry("d.ts")}`),
  );
  const baseText = { "a.ts": ["export const keep = 1;", BOUNDARY_A, BOUNDARY_B, ""].join("\n") };
  const second = moveProof(keeps, baseText);
  assert.deepEqual(second.failures, [failure(CAST, 2, entry("a.ts"), "removed")]);
  assert.ok(formatMoveSummary(second).includes(`${CAST} removed 2 changed ${entry("a.ts")}`));
  const repeat = diffOf(
    patchFile("a.ts", [`-${BOUNDARY_A}`]),
    addFile("b.ts", [BOUNDARY_A]),
    castRows(`+${entry("b.ts")}`, `+${entry("b.ts")}`),
  );
  const third = moveProof(repeat);
  assert.deepEqual(third.failures, [failure(CAST, 3, entry("b.ts"))]);
});

const FORMER = "packages/core/src/engine/engine-types.ts";
const PART = "packages/core/src/engine/types/part.ts";
const DECL = "export interface Moved { log: IGwenLogger }";
const LOGGER = 'import type { IGwenLogger } from "@gwenjs/schema";';
const BRIDGE = 'import type { WasmBridgeImpl } from "./wasm-bridge";';
const MEMORY = 'import type { EngineMemory } from "./engine-memory.js";';
const ALIASED = 'import { type A, b as c } from "./ab";';
const BASE_TEXT = {
  [FORMER]: [LOGGER, BRIDGE, MEMORY, ALIASED, "export const keep = 1;", DECL, ""].join("\n"),
};
const lose = patchFile(FORMER, [" export const keep = 1;", `-${DECL}`]);
const partDiff = (name, lines) => diffOf(lose, addFile(name, [...lines, DECL]));

test("case 10 a accepts imports of a created part", () => {
  const lines = [
    LOGGER,
    'import type { WasmBridgeImpl } from "../wasm-bridge";',
    'import type { EngineMemory } from "../engine-memory.js";',
    "import {",
    "  type A,",
    "  b as c,",
    '} from "../ab";',
    'import type { Other } from "../engine-types";',
  ];
  const proof = moveProof(partDiff(PART, lines), BASE_TEXT);
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.moved, 1);
  assert.equal(proof.glue, 8);
  assert.equal(proof.edited, 0);
});

test("case 10 a guards fail once and with no base text", () => {
  const nope = 'import type { Nope } from "@gwenjs/schema";';
  const back = 'import type { Other } from "../engine-types";';
  const diff = partDiff(PART, [LOGGER, nope, back]);
  const proof = moveProof(diff, BASE_TEXT);
  assert.deepEqual(proof.failures, [failure(PART, 2, nope)]);
  assert.equal(proof.pass, false);
  assert.equal(formatMoveSummary(proof), `moved 1 glue 2 edited 1\n${PART} added 2 changed ${nope}`);
  const bare = [failure(PART, 1, LOGGER), failure(PART, 2, nope), failure(PART, 3, back)];
  assert.deepEqual(moveProof(diff).failures, bare);
  assert.deepEqual(moveProof(diff, {}).failures, bare);
});

test("case 10 b other import fails once", () => {
  const other = 'import type { IGwenLogger } from "../other";';
  const back = 'import type { Other } from "../engine-types";';
  const diff = partDiff(PART, [LOGGER, other, back]);
  const proof = moveProof(diff, BASE_TEXT);
  assert.deepEqual(proof.failures, [failure(PART, 2, other)]);
  assert.equal(proof.pass, false);
  const bare = [failure(PART, 1, LOGGER), failure(PART, 2, other), failure(PART, 3, back)];
  assert.deepEqual(moveProof(diff).failures, bare);
  assert.deepEqual(moveProof(diff, {}).failures, bare);
});

test("case 10 b accepts moved names and guards fail once", () => {
  const stay = 'import type { Stay } from "./b";';
  const wrong = 'import type { Moved } from "./c";';
  const js = 'import type { Moved } from "./c.js";';
  const decls = [
    "export interface Moved {}",
    "export interface Moved2 {}",
    "export interface Moved3 {}",
  ];
  const diff = diffOf(
    patchFile("src/a.ts", [
      ...decls.map((line) => `-${line}`),
      '+import type { Moved } from "./b";',
      "+import {",
      "+  Moved2,",
      "+  Moved3,",
      '+} from "./b";',
      `+${stay}`,
      `+${wrong}`,
      `+${js}`,
    ]),
    addFile("src/b.ts", decls),
  );
  const proof = moveProof(diff);
  assert.deepEqual(proof.failures, [
    failure("src/a.ts", 6, stay),
    failure("src/a.ts", 7, wrong),
    failure("src/a.ts", 8, js),
  ]);
  assert.equal(proof.moved, 3);
  assert.equal(proof.glue, 5);
});

test("a split in two parts holds case 10 imports", () => {
  const second = "packages/core/src/engine/types/second.ts";
  const fn = "export interface Second { log: IGwenLogger }";
  const diff = diffOf(
    patchFile(FORMER, [" export const keep = 1;", `-${DECL}`, `-${fn}`]),
    addFile(PART, [LOGGER, DECL]),
    addFile(second, [LOGGER, fn]),
  );
  const base = { [FORMER]: [LOGGER, "export const keep = 1;", DECL, fn, ""].join("\n") };
  const proof = moveProof(diff, base);
  assert.deepEqual(proof.failures, []);
  assert.equal(proof.pass, true);
  assert.equal(proof.moved, 2);
  assert.equal(proof.glue, 2);
  assert.deepEqual(moveProof(diff, base), proof);
  const empty = moveProof("", { "a.ts": "x" });
  assert.equal(empty.pass, true);
  assert.equal(empty.moved, 0);
  assert.equal(empty.edited, 0);
  assert.deepEqual(empty.failures, []);
});

test("baseTextOf reads the ts former file only", () => {
  const diff = diffOf(
    patchFile("src/a.ts", ["-export const a = 1;"]),
    addFile("src/b.ts", ["export const a = 1;"]),
    patchFile("src/c.rs", ["-fn c() {}"]),
    patchFile("src/d.ts", ["-export const d = 1;"]),
    patchFile("README.md", ["-text"]),
  );
  const seen = [];
  const read = (file) => {
    seen.push(file);
    if (file === "src/b.ts") throw new Error("absent from the base");
    if (file === "src/d.ts") return null;
    return `base of ${file}`;
  };
  assert.deepEqual(baseTextOf(diff, read), {
    "src/a.ts": "base of src/a.ts",
    "src/c.rs": "base of src/c.rs",
  });
  assert.equal(seen.includes("README.md"), false);
});
