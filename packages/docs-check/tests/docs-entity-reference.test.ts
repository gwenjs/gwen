import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const COMPONENT_PAGES = ["docs/essentials/components.md", "docs/fr/essentials/components.md"];

function lines(file: string): string[] {
  return readFileSync(path.join(repoRoot, file), "utf8").split("\n");
}

describe("Types.entity in the component pages", () => {
  it.each(COMPONENT_PAGES)("%s lists Types.entity with its { index, generation } value", (file) => {
    const row = lines(file).find((line) => line.startsWith("| `Types.entity`"));
    expect(row).toBeDefined();
    expect(row).toContain("{ index, generation }");
  });

  it("docs/essentials/components.md names the index and generation lanes as Uint32Array", () => {
    const sentence = lines("docs/essentials/components.md").find(
      (line) => line.includes("`chunk.get(Def)`") && line.includes("`Types.entity`"),
    );
    expect(sentence).toBeDefined();
    expect(sentence).toMatch(/`Types\.entity` is `\{ index, generation \}`, both `Uint32Array`/);
  });
});
