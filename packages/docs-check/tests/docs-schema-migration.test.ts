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

describe("schema migration note", () => {
  it("both schema pages hold a Migration section naming GWEN_FRAMEWORK_HOOK_NAMESPACES", () => {
    for (const rel of ["docs/api/schema.md", "docs/fr/api/schema.md"]) {
      const section = migrationLines(text(rel)).join("\n");
      expect(section.length, `${rel} has a "## Migration" section`).toBeGreaterThan(0);
      expect(section, `${rel} names the export`).toContain("GWEN_FRAMEWORK_HOOK_NAMESPACES");
    }
  });
});
