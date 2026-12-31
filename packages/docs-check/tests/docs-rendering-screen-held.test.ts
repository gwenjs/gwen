import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  {
    lang: "EN",
    file: "docs/rendering/screen.md",
    start: "When the element of a game changes its size",
    words: ["next picture", "never empty", "window", "same picture", "last picture stays"],
  },
  {
    lang: "FR",
    file: "docs/fr/rendering/screen.md",
    start: "Quand l'élément d'un jeu change de taille",
    words: ["image suivante", "jamais vide", "window", "même image", "dernière image reste"],
  },
];

describe("screen page, a size an element takes", () => {
  it("an element resize waits a picture, EN and FR", () => {
    for (const { lang, file, start, words } of PAGES) {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      const from = text.indexOf(start);
      expect(from, `${lang} page has no paragraph starting with ${start}`).toBeGreaterThanOrEqual(
        0,
      );
      const paragraph = text.slice(from, text.indexOf("\n\n", from)).replaceAll("\n", " ");
      for (const word of words) {
        expect(paragraph, `${lang} paragraph does not hold ${word}`).toContain(word);
      }
    }
  });
});
