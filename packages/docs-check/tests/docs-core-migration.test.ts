import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function text(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

/** The lines of the `## Migration` section of `page`, up to the next `## ` heading. */
function migrationLines(page: string): string[] {
  const lines = page.split("\n");
  const start = lines.indexOf("## Migration");
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return end === -1 ? rest : rest.slice(0, end);
}

/** The first line of `lines` that names `old` between backticks, or an empty text. */
function rowOf(lines: string[], old: string): string {
  return lines.find((line) => line.includes(`\`${old}\``)) ?? "";
}

/** One removed name, its replacement text as the row must hold it. */
const ROWS: readonly (readonly [old: string, replacements: readonly string[]])[] = [
  ["hasPhysics", ["useWasmSurface(...).variant"]],
  ["getPhysicsBridge", [".exports", ".requireExports()"]],
  ["WasmEnginePhysics2D", ["Physics2DWasmBridge"]],
  ["WasmEnginePhysics3D", ["Physics3DWasmBridge"]],
];

function expectMigration(rel: string): void {
  const lines = migrationLines(text(rel));
  expect(lines.length, `${rel} has a "## Migration" section`).toBeGreaterThan(0);
  const missing: string[] = [];
  for (const [old, replacements] of ROWS) {
    const row = rowOf(lines, old);
    if (row === "") missing.push(`${old}: no row`);
    for (const replacement of replacements) {
      if (!row.includes(replacement)) missing.push(`${old}: no ${replacement}`);
    }
  }
  expect({ missing }).toEqual({ missing: [] });
}

/** The `WasmEnginePhysics3D` row of `rel` holds `lives` and none of the `stale` texts. */
function expectLivesIn(rel: string, lives: string, stale: readonly string[]): void {
  const row = rowOf(migrationLines(text(rel)), "WasmEnginePhysics3D");
  expect(row, `${rel} has a WasmEnginePhysics3D row`).not.toBe("");
  expect({
    lives: row.includes(lives),
    stale: stale.filter((words) => row.includes(words)),
  }).toEqual({ lives: true, stale: [] });
}

describe("core migration note", () => {
  it("EN page lists removed names and replacements", () => {
    expectMigration("docs/api/core.md");
  });

  it("EN page says the 3D type lives in @gwenjs/physics3d", () => {
    expectLivesIn("docs/api/core.md", "lives in `@gwenjs/physics3d`", [
      "exported by core",
      "core-nophys-2",
    ]);
  });

  it("FR page lists removed names and replacements", () => {
    expectMigration("docs/fr/api/core.md");
  });

  it("FR page says the 3D type lives in @gwenjs/physics3d", () => {
    expectLivesIn("docs/fr/api/core.md", "défini dans `@gwenjs/physics3d`", [
      "exporté par core",
      "core-nophys-2",
    ]);
  });
});
