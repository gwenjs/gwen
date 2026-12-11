import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const OLD_NAMES = ["Physics2DStaleEntityError", "Physics3DStaleEntityError"];
const MIGRATION_PAGES = ["docs/api/physics-core.md", "docs/fr/api/physics-core.md"];
const DOC_PAGES = [
  "docs/api/errors.md",
  "docs/fr/api/errors.md",
  "docs/advanced/error-bus.md",
  "docs/fr/advanced/error-bus.md",
];
const PACKAGE_FILES = [
  "packages/physics2d/README.md",
  "packages/physics3d/README.md",
  "packages/physics2d/errors.table.json",
  "packages/physics3d/errors.table.json",
  "packages/physics2d/src/errors.generated.ts",
  "packages/physics3d/src/errors.generated.ts",
];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Lines of the `## Migration` section, up to the next `## ` heading. */
function migration(markdown: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === "## Migration");
  expect(start, "the page has no `## Migration` section").toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return end === -1 ? rest : rest.slice(0, end);
}

/** The page without its `## Migration` section. */
function outsideMigration(markdown: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === "## Migration");
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return [...lines.slice(0, start), ...(end === -1 ? [] : rest.slice(end))].join("\n");
}

function namesIn(text: string): string[] {
  return OLD_NAMES.filter((name) => text.includes(name));
}

describe("removed stale entity classes", () => {
  it("both Migration tables hold a row for each removed stale entity class", () => {
    for (const page of MIGRATION_PAGES) {
      const rows = migration(read(page)).filter((line) => line.startsWith("|"));
      for (const name of OLD_NAMES) {
        const matching = rows.filter((row) => row.split("|")[2]?.includes(name));
        expect(matching, `${page}: one row for ${name}`).toHaveLength(1);
        const newCell = matching[0]?.split("|")[3] ?? "";
        expect(newCell, `${page}: New column of ${name}`).toContain("PhysicsStaleEntityError");
        expect(newCell, `${page}: New column of ${name}`).toContain("@gwenjs/physics-core");
      }
    }
  });

  it("no doc page names a removed stale entity class", () => {
    for (const page of DOC_PAGES) {
      expect(namesIn(read(page)), page).toEqual([]);
    }
    for (const page of MIGRATION_PAGES) {
      expect(namesIn(outsideMigration(read(page))), page).toEqual([]);
    }
  });

  it("no README or error table names a removed stale entity class", () => {
    for (const file of PACKAGE_FILES) {
      expect(namesIn(read(file)), file).toEqual([]);
    }
  });
});
