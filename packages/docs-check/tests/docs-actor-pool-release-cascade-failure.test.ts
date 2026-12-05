import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("actor pool page — a release whose child or superseded release throws", () => {
  it.each([
    {
      file: "docs/advanced/actor-pool.md",
      sentence:
        "If a child throws while its parent is released, the other children are still released or despawned, the parent slot still goes back to the pool dormant and available, and the error follows the same rule as a callback error. If a callback throws while `acquire()` replaces a destroyed id in its slot, the new actor is still acquired and the error is emitted on the engine error bus.",
    },
    {
      file: "docs/fr/advanced/actor-pool.md",
      sentence:
        "Si un enfant lève une erreur pendant le release de son parent, les autres enfants sont quand même relâchés ou détruits, le slot du parent retourne au pool dormant et disponible, et l'erreur suit la même règle qu'une erreur de callback. Si un callback lève une erreur pendant que `acquire()` remplace un id détruit dans son slot, le nouvel acteur est quand même acquis et l'erreur est émise sur le bus d'erreurs du moteur.",
    },
  ])(
    "$file says a failing child does not stop a release and a failing superseded release does not fail acquire",
    ({ file, sentence }) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
      expect(page).toContain(sentence);
    },
  );
});
