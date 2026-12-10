import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The lines of the `## Migration` section of `rel`, up to the next `## ` heading. */
function migrationLines(rel: string): string[] {
  const lines = readFileSync(path.join(root, rel), "utf8").split("\n");
  const start = lines.indexOf("## Migration");
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return end === -1 ? rest : rest.slice(0, end);
}

function expectDetectorRow(rel: string): void {
  const lines = migrationLines(rel);
  expect(lines.length, `${rel} has a "## Migration" section`).toBeGreaterThan(0);
  const row = lines.find((line) => line.includes("`detectCoreVariant`")) ?? "";
  expect({
    row: row !== "",
    names: row.includes("`meta.coreBuild`"),
  }).toEqual({ row: true, names: true });
}

describe("core migration note: the build detector", () => {
  it("the migration note names detectCoreVariant and its replacement, EN and FR", () => {
    expectDetectorRow("docs/api/core.md");
    expectDetectorRow("docs/fr/api/core.md");
  });
});
