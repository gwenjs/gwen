import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function page(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

/** The text of the `### GwenEngineServices` section, up to the next heading. */
function section(text: string): string {
  const start = text.indexOf("### GwenEngineServices\n");
  expect(start, "a ### GwenEngineServices heading").toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + 1);
  const next = rest.search(/\n#{2,3} /);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("GwenEngineServices docs", () => {
  it("both languages document GwenEngineServices", () => {
    for (const rel of ["docs/api/schema.md", "docs/fr/api/schema.md"]) {
      const body = section(page(rel));
      expect(body, rel).toContain('declare module "@gwenjs/schema"');
      expect(body, rel).toContain("interface GwenEngineServices");
    }
    for (const rel of ["docs/kit/custom-plugin.md", "docs/fr/kit/custom-plugin.md"]) {
      const text = page(rel);
      expect(text, rel).toContain("GwenEngineServices");
      expect(text, rel).toContain("AUGMENT_TARGET");
    }
  });
});
