import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  {
    lang: "EN",
    file: "docs/rendering/screen.md",
    start: "When the root is `body`",
    words: ["margin", "border"],
    old: "height of `<html>`",
  },
  {
    lang: "FR",
    file: "docs/fr/rendering/screen.md",
    start: "Quand la racine est `body`",
    words: ["marge", "bordure"],
    old: "hauteur de `<html>`",
  },
];

describe("screen page, a body root with no height", () => {
  it("a body with no height gets its room in the window, in EN and FR", () => {
    for (const { lang, file, start, words, old } of PAGES) {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      const from = text.indexOf(start);
      expect(from, `${lang} page has no paragraph starting with ${start}`).toBeGreaterThanOrEqual(
        0,
      );
      const paragraph = text.slice(from, text.indexOf("\n\n", from));
      for (const word of words) {
        expect(paragraph, `${lang} paragraph does not hold ${word}`).toContain(word);
      }
      expect(paragraph, `${lang} paragraph still gives the old rule`).not.toContain(old);
    }
  });
});
