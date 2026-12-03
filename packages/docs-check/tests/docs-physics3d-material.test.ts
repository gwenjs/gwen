import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function pageText(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

const PAGES = [
  "docs/physics/physics3d-composables.md",
  "docs/fr/physics/physics3d-composables.md",
  "docs/api/physics3d.md",
  "docs/fr/api/physics3d.md",
];

describe("physics3d collider material docs", () => {
  it("the physics3d pages list restitution and friction on the box, sphere and capsule options", () => {
    expect(PAGES).toHaveLength(4);
    for (const file of PAGES) {
      const text = pageText(file);
      expect(text, file).toContain("`friction`");
      expect(text, file).toContain("`restitution`");
    }
    for (const file of PAGES.slice(0, 2)) {
      const text = pageText(file);
      expect(text, file).toContain("- `friction?: number`");
      expect(text, file).toContain("- `restitution?: number`");
    }
    for (const file of PAGES.slice(2)) {
      const text = pageText(file);
      expect(text, file).toContain("`material`, `friction`, `restitution`");
      expect(text, file).toContain("  friction?: number\n  restitution?: number\n}");
    }
  });

  it("the physics3d pages say an explicit number overrides the preset field by field", () => {
    expect(PAGES).toHaveLength(4);
    const needles: Record<string, string> = {
      "docs/physics/physics3d-composables.md":
        "overrides that one field of the `material` preset, `0` included",
      "docs/fr/physics/physics3d-composables.md":
        "remplace ce seul champ du preset `material`, `0` compris",
      "docs/api/physics3d.md": "overrides that field of the `material` preset, `0` included",
      "docs/fr/api/physics3d.md": "remplace ce champ du preset `material`, `0` compris",
    };
    for (const file of PAGES) {
      const needle = needles[file];
      expect(needle, file).toBeDefined();
      expect(pageText(file), file).toContain(needle);
    }
  });
});
