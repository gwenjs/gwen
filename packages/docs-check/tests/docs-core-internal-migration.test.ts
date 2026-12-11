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

const ENTRIES = ["@gwenjs/core/internal", "@gwenjs/core/bootstrap", "@gwenjs/core/hmr"];

/** What the best row of `rel` lacks among the entries it must name: one row names all three. */
function missingEntries(rel: string): string[] {
  const lines = migrationLines(text(rel));
  expect(lines.length, `${rel} has a "## Migration" section`).toBeGreaterThan(0);
  const lacks = (line: string): string[] =>
    ENTRIES.filter((entry) => !line.includes(`\`${entry}\``));
  const rows = lines.filter(
    (line) => line.startsWith("|") && ENTRIES.some((entry) => !lacks(line).includes(entry)),
  );
  const best = rows.map(lacks).sort((a, b) => a.length - b.length)[0];
  return best ?? ENTRIES;
}

describe("core internal entry migration note", () => {
  it("docs/api/core.md Migration maps the internal names", () => {
    expect(missingEntries("docs/api/core.md")).toEqual([]);
  });

  it("docs/fr/api/core.md Migration maps the internal names", () => {
    expect(missingEntries("docs/fr/api/core.md")).toEqual([]);
  });
});
