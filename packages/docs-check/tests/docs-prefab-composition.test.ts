/** @file The prefab composition rule and the `useTransform()` keep rule are stated in the docs and the JSDoc. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
}

describe("prefab composition docs", () => {
  it("the JSDoc and the prefabs pages state one slot at the first place, later defaults win", () => {
    const jsdoc = read("packages/core/src/actor/runtime/define-prefab.ts").replace(/ \* /g, "");
    expect(jsdoc).not.toContain("keeps its first slot");
    expect(jsdoc).toContain("One slot per component, at its first place. Later defaults win.");
    expect(jsdoc).toContain("Each prefab expands once.");

    const en = read("docs/essentials/prefabs.md");
    expect(en).toContain("One slot per component, at its first place. Later defaults win.");
    expect(en).toContain("Each prefab expands once");

    const fr = read("docs/fr/essentials/prefabs.md");
    expect(fr).toContain(
      "Un seul slot par composant, à sa première place. Les defaults posés plus tard l'emportent.",
    );
    expect(fr).toContain("Chaque prefab ne s'expanse qu'une fois");
  });

  it("the core API pages say useTransform keeps an existing 2D node", () => {
    expect(read("docs/api/core.md")).toContain(
      "It keeps an existing 2D node: pose and parent stay as they are.",
    );
    expect(read("docs/fr/api/core.md")).toContain(
      "Elle garde un nœud 2D existant : la pose et le parent restent tels quels.",
    );
  });
});
