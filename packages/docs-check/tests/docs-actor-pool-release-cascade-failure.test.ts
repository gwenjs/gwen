import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("actor pool page — a release whose child throws", () => {
  it.each([
    {
      file: "docs/advanced/actor-pool.md",
      sentence:
        "If a child throws while its parent is released, the other children are still released or despawned, the parent slot still goes back to the pool dormant and available, and the error follows the same rule as a callback error.",
      gone: "replaces a destroyed id in its slot",
    },
    {
      file: "docs/fr/advanced/actor-pool.md",
      sentence:
        "Si un enfant lève une erreur pendant le release de son parent, les autres enfants sont quand même relâchés ou détruits, le slot du parent retourne au pool dormant et disponible, et l'erreur suit la même règle qu'une erreur de callback.",
      gone: "remplace un id détruit dans son slot",
    },
  ])("$file says a failing child does not stop a release", ({ file, sentence, gone }) => {
    const page = readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
    expect(page).toContain(sentence);
    expect(page).not.toContain(gone);
  });
});
