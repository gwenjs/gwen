/** What `await using` keeps of the context: the EN and FR pages. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function page(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The words of `words` that `file` does not hold, its line breaks folded. */
function missing(file: string, words: readonly string[]): string[] {
  const prose = page(file).replace(/\s+/g, " ");
  return words.filter((word) => !prose.includes(word));
}

it("await using words", () => {
  expect([
    missing("docs/advanced/async-context.md", [
      "`await using` works too: the code after the block has the context.",
      "A release has none, from its first line, so read what it needs before.",
    ]),
    missing("docs/fr/advanced/async-context.md", [
      "`await using` fonctionne aussi : le code après le bloc a le contexte.",
      "Une libération n'en a aucun, dès sa première ligne : lisez avant ce dont elle a besoin.",
    ]),
  ]).toEqual([[], []]);
});

it("pipeline row", () => {
  const rows = ["docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"].map(
    (file) => {
      const lines = page(file).split("\n");
      const row = lines.find((line) => line.startsWith("| `gwen:async-context` |"));
      return row?.includes("`await using`") ?? false;
    },
  );
  expect(rows).toEqual([true, true]);
});
