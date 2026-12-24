/** The `CORE:OUTSIDE_SCENE_CONTEXT` entry names an `await` in a helper, on the EN and FR errors pages. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The words of `file` the entry's section, up to the next `###`, does not hold. */
function missingWords(file: string, words: readonly string[]): string[] {
  const page = readFileSync(path.join(repoRoot, file), "utf8");
  const section =
    page.split(/^### /m).find((part) => part.startsWith("CORE:OUTSIDE_SCENE_CONTEXT ")) ?? "";
  return words.filter((word) => !section.includes(word));
}

it("the EN errors entry names the await in a helper and links to async contexts", () => {
  expect(
    missingWords("docs/api/errors.md", [
      "The call is outside `defineScene()`.",
      "Capture the handle synchronously in the factory, then use it as a closure after await.",
      "After an `await` in a helper called from `onEnter`",
      "an actor it spawns",
      "throws this code",
      "Write the `await` in `onEnter`",
      "in the factory, write the async function directly inside `withAsyncContext(...)`",
      "](/advanced/async-context)",
    ]),
  ).toEqual([]);
});

it("the FR errors entry names the await in a helper and links to async contexts", () => {
  expect(
    missingWords("docs/fr/api/errors.md", [
      "L'appel est hors de `defineScene()`.",
      "Capturez la poignée dans la fabrique, puis utilisez-la comme closure après `await`.",
      "Après un `await` dans une fonction d'aide appelée depuis `onEnter`",
      "un acteur qu'elle spawne",
      "lève ce code",
      "Écrivez l'`await` dans `onEnter`",
      "dans la factory, écrivez la fonction async directement dans `withAsyncContext(...)`",
      "](/fr/advanced/async-context)",
    ]),
  ).toEqual([]);
});
