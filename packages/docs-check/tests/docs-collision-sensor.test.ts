import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGES = [
  ["docs/api/physics-core.md", "## Events"],
  ["docs/fr/api/physics-core.md", "## Événements"],
] as const;

/** The paragraph of the Events section that names bit 3, or an empty string. */
function bit3Paragraph(rel: string, heading: string): string {
  const page = readFileSync(path.join(root, rel), "utf8");
  const section = page.split(`\n${heading}\n`)[1]?.split("\n## ")[0] ?? "";
  return section.split("\n").find((line) => /\bbit 3\b/i.test(line)) ?? "";
}

describe("the sensor bit of a collision record", () => {
  it("the physics-core API pages say bit 3 is a sensor pair", () => {
    for (const [rel, heading] of PAGES) {
      const paragraph = bit3Paragraph(rel, heading);
      expect(paragraph, `${rel}, ${heading}: bit 3 of the flags`).toContain("`flags`");
      expect(paragraph, `${rel}, ${heading}: the field bit 3 sets`).toContain("`sensor`");
    }
  });
});
