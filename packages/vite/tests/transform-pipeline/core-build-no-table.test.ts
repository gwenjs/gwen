/**
 * The build plugin holds no table of physics package names: the core build of a package comes
 * from its module declaration (`meta.coreBuild.id`).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const SOURCES = ["../../src/transforms/variant-guard.ts", "../../src/index.ts"] as const;
const BASELINE = "../../../../architecture/baseline.json";

function readRelative(path: string): string {
  return readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf-8");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Rows of the dependency baseline, whatever key holds them. */
function baselineRows(): readonly Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(readRelative(BASELINE));
  const rows: Record<string, unknown>[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!isRecord(value)) return;
    if (typeof value["file"] === "string" && typeof value["rule"] === "string") rows.push(value);
    else for (const item of Object.values(value)) visit(item);
  };
  visit(parsed);
  return rows;
}

it("no physics package literal", () => {
  for (const path of SOURCES) {
    expect(readRelative(path), path).not.toContain("@gwenjs/physics");
  }
  const rows = baselineRows().filter(
    (row) =>
      row["rule"] === "names" && row["file"] === "packages/vite/src/transforms/variant-guard.ts",
  );
  expect(rows).toEqual([]);
});
