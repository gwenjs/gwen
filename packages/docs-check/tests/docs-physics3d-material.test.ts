import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function pageText(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Text from the first `start` to the next `end` after it. A missing marker fails the test. */
function block(text: string, start: string, end: string, file: string): string {
  const from = text.indexOf(start);
  expect(from, `${file}: ${start}`).toBeGreaterThanOrEqual(0);
  const to = text.indexOf(end, from + start.length);
  expect(to, `${file}: ${end}`).toBeGreaterThan(from);
  return text.slice(from, to);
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

  it("the physics3d pages list friction, restitution and material on the mesh options", () => {
    expect(PAGES).toHaveLength(4);
    const composables = [
      {
        file: "docs/physics/physics3d-composables.md",
        paragraph: "**Mesh** accepts",
        list: "**Mesh collider (concave):**",
        noMaterial: "It has no `material`",
        override: "overrides that one field",
      },
      {
        file: "docs/fr/physics/physics3d-composables.md",
        paragraph: "**Mesh** accepte",
        list: "**Collider de mesh (concave) :**",
        noMaterial: "Il n'a pas de `material`",
        override: "remplace ce seul champ",
      },
    ];
    for (const page of composables) {
      const text = pageText(page.file);
      const paragraph = block(text, page.paragraph, "\n\n", page.file);
      for (const name of ["friction", "restitution", "material"]) {
        expect(paragraph, page.file).toContain(`\`${name}\``);
      }
      expect(paragraph, page.file).toContain(page.override);
      expect(paragraph, page.file).not.toContain(page.noMaterial);
      const list = block(text, page.list, "\n\n", page.file);
      expect(list, page.file).toContain("- `friction?: number`");
      expect(list, page.file).toContain("- `restitution?: number`");
      expect(list, page.file).toContain("- `material?: string`");
    }
    for (const file of PAGES.slice(2)) {
      const signature = block(
        pageText(file),
        "#### useMeshCollider",
        "#### useConvexCollider",
        file,
      );
      expect(signature, file).toContain("  friction?: number\n");
      expect(signature, file).toContain("  restitution?: number\n");
      expect(signature, file).toContain("  material?: string\n");
      expect(signature, file).toContain("  isSensor?: boolean\n");
      expect(signature, file).not.toContain("  sensor?: boolean");
      expect(signature, file).not.toContain("source: string |");
    }
  });
});
