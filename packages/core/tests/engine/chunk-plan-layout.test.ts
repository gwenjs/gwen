import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));

function read(path: string): string {
  const full = join(here, path);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

const plan = read("../../src/engine/chunk-plan.ts");
const query = read("../../src/engine/chunk-query.ts");
const baseline = read("../../../../architecture/baseline.json");
const exemptions = read("../../../../scripts/oxlint/cast-exemptions.json");

const MOVED = [
  "FieldPlan",
  "DefPlan",
  "partsFor",
  "SCALAR",
  "VEC2",
  "VEC3",
  "VEC4",
  "COLOR",
  "ENTITY",
  "kindFor",
  "planQuery",
  "sameLaneSlice",
  "asChunkColumns",
  "buildColumns",
];

/** True when `text` declares `name` at the top level, exported or not. */
function declares(text: string, name: string): boolean {
  return new RegExp(`^(export )?(function|const|interface|class|type) ${name}\\b`, "m").test(text);
}

/** True when `text` declares `name` with the `export` keyword. */
function exports(text: string, name: string): boolean {
  return new RegExp(`^export (function|const|interface|class|type) ${name}\\b`, "m").test(text);
}

/** Names of every `export { ... } from "./chunk-plan.js"` statement, `type` markers removed. */
function reexported(text: string): string[] {
  const pattern = /^export (?:type )?\{([^}]*)\} from "\.\/chunk-plan\.js";/gm;
  return [...text.matchAll(pattern)].flatMap((match) =>
    (match[1] ?? "")
      .split(",")
      .map((name) => name.trim().replace(/^type\s+/, ""))
      .filter((name) => name.length > 0),
  );
}

it("chunk-plan declares the plan code", () => {
  for (const name of ["planQuery", "buildColumns", "asChunkColumns", "sameLaneSlice"]) {
    expect(exports(plan, name), `${name} exported`).toBe(true);
  }
  for (const name of ["partsFor", "kindFor", "FieldPlan"]) {
    expect(declares(plan, name), `${name} declared`).toBe(true);
    expect(exports(plan, name), `${name} not exported`).toBe(false);
  }
});

it("chunk-query no longer declares the plan code", () => {
  for (const name of MOVED) {
    expect(declares(query, name), `${name} declared in chunk-query`).toBe(false);
  }
  for (const name of ["ChunkCursor", "ChunkIter", "ChunkQuery", "ChunkStep"]) {
    expect(declares(query, name), `${name} kept in chunk-query`).toBe(true);
  }
});

it("chunk-query re-exports the plan entry points", () => {
  expect(reexported(query).sort()).toEqual([
    "DefPlan",
    "asChunkColumns",
    "buildColumns",
    "planQuery",
  ]);
  expect(/^export type \{[^}]*\bDefPlan\b[^}]*\} from "\.\/chunk-plan\.js";/m.test(query)).toBe(
    true,
  );
});

it("the baseline has no size row for the chunk files", () => {
  const rows = baseline.split("\n");
  const sizeRows = rows.filter(
    (line) =>
      line.includes('"rule":"size:ts"') &&
      (line.includes("engine/chunk-query.ts") || line.includes("engine/chunk-plan.ts")),
  );
  expect(sizeRows).toEqual([]);
  const nameRows = rows.filter(
    (line) =>
      line.includes('"rule":"forbidden-name:GwenEngine"') &&
      line.includes('"file":"packages/core/src/engine/chunk-query.ts"'),
  );
  expect(nameRows.length).toBe(1);
  expect(query.split("\n").length).toBeLessThan(500);
});

it("the cast exemption follows the cast to chunk-plan", () => {
  expect(exemptions).toContain('"packages/core/src/engine/chunk-plan.ts"');
  expect(exemptions).not.toContain('"packages/core/src/engine/chunk-query.ts"');
});
