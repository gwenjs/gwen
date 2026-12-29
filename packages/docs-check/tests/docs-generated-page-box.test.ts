import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  {
    file: "docs/guide/project-structure.md",
    box: `::: info Auto-generated files
GWEN makes \`index.html\` and \`main.ts\`: a game needs neither. To set a title, an icon or a font, write your own \`index.html\` at the root of the game. \`gwen dev\` shows it, and \`gwen build\` publishes it.
:::`,
  },
  {
    file: "docs/fr/guide/project-structure.md",
    box: `::: info Fichiers auto-générés
GWEN fabrique \`index.html\` et \`main.ts\` : un jeu n'a besoin d'aucun des deux. Pour choisir un titre, une icône ou une police, écrivez votre propre \`index.html\` à la racine du jeu. \`gwen dev\` la montre et \`gwen build\` la publie.
:::`,
  },
] as const;

describe("the page GWEN makes, in the project structure guide", () => {
  it("the auto-generated files box says when to write an index.html", () => {
    for (const { file, box } of PAGES) {
      expect(readFileSync(path.join(repoRoot, file), "utf8"), file).toContain(box);
    }
  });
});
