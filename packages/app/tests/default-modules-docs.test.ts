import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function migrationOf(file: string): string {
  const text = readFileSync(fileURLToPath(new URL(`../../../${file}`, import.meta.url)), "utf-8");
  const start = text.indexOf("\n## Migration");
  if (start < 0) return "";
  const rest = text.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  return next < 0 ? rest : rest.slice(0, next);
}

describe("api docs of the app", () => {
  it("both api docs have a Migration section", () => {
    for (const file of ["docs/api/app.md", "docs/fr/api/app.md"]) {
      const section = migrationOf(file);
      expect(section, file).toContain("`RenderHostPlugin`");
      expect(section, file).toContain("`ScreenPlugin`");
      expect(section, file).toContain("`@gwenjs/renderer-core`");
      expect(section, file).toContain("`GwenApp.plugins`");
    }
  });
});
