/** What `await using`, the typed `onEnter` and a nested `await` keep: the EN and FR pages. */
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

it("typed form words", () => {
  expect([
    missing("docs/advanced/async-context.md", [
      "`self.onEnter` under any name of the argument, or `onEnter` destructured from it",
      "It is not followed when the build cannot be sure",
      "the argument or the name is shadowed or written again",
      "the call goes through `?.`, `[...]` or a copy of the argument",
      "the parameter has a default or is a rest parameter",
      "a factory passed by name is exported or used for something else",
    ]),
    missing("docs/fr/advanced/async-context.md", [
      "`self.onEnter` quel que soit le nom de l'argument, ou `onEnter` tiré de lui",
      "Il n'est pas suivi quand le build ne peut pas être sûr",
      "l'argument ou le nom est masqué ou réécrit",
      "l'appel passe par `?.`, par `[...]` ou par une copie de l'argument",
      "le paramètre a une valeur par défaut ou est un paramètre de reste",
      "une factory passée par son nom est exportée ou sert à autre chose",
    ]),
  ]).toEqual([[], []]);
});

it("pipeline row typed", () => {
  const rows = ["docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"].map(
    (file) => {
      const lines = page(file).split("\n");
      const row = lines.find((line) => line.startsWith("| `gwen:async-context` |"));
      return row?.includes("`self.onEnter`") ?? false;
    },
  );
  expect(rows).toEqual([true, true]);
});

it("nested await words", () => {
  const refusals = [
    "such as a nested `await`",
    "A nested `await` inside an await argument",
    "the inner await to a const",
    "comme un `await` imbriqué",
    "Un `await` imbriqué dans l'argument",
    "l'await intérieur à un const",
  ];
  const files = [
    "packages/vite/errors.table.json",
    ...["advanced/async-context.md", "advanced/build-pipeline.md", "api/errors.md"].flatMap(
      (file) => [`docs/${file}`, `docs/fr/${file}`],
    ),
  ];
  const read = files.map((file) => [file, refusals.filter((words) => page(file).includes(words))]);
  expect(read).toEqual(files.map((file) => [file, []]));
});
