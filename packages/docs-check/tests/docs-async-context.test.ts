/** When a handler holds the context, and what a lost one does: the EN and FR pages. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The prose of `file`, its line breaks folded. */
function prose(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
}

/** The words of `words` that `file` does not hold. */
function missing(file: string, words: readonly string[]): string[] {
  const page = prose(file);
  return words.filter((word) => !page.includes(word));
}

it("each part only", () => {
  const en = "docs/advanced/async-context.md";
  const fr = "docs/fr/advanced/async-context.md";
  expect([
    missing(en, [
      "The context is there in each part of the handler, not while it waits.",
      "a timer that fires while the handler waits",
      "throws `CORE:OUTSIDE_SCENE_CONTEXT`",
    ]),
    missing(fr, [
      "Le contexte est là dans chaque partie du handler, pas pendant qu'il attend.",
      "un timer qui se déclenche pendant que le handler attend",
      "lève `CORE:OUTSIDE_SCENE_CONTEXT`",
    ]),
    [en, fr].filter((file) => prose(file).includes("executeAsync")),
  ]).toEqual([[], [], []]);
});

it("no limit left", () => {
  const pages = [
    ["docs/advanced/async-context.md", /One limit|stays? current|not covered yet/],
    ["docs/fr/advanced/async-context.md", /Une limite|rester? actif|pas encore couvert/],
  ] as const;
  expect(pages.filter(([file, never]) => never.test(prose(file)))).toEqual([]);
});

it("for await works like await", () => {
  const rows = ["docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"].map(
    (file) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8");
      const row = page.split("\n").find((line) => line.startsWith("| `gwen:async-context` |"));
      return row?.includes("`for await`") ?? false;
    },
  );
  expect([
    missing("docs/advanced/async-context.md", ["`for await` works like `await`"]),
    missing("docs/fr/advanced/async-context.md", ["`for await` fonctionne comme `await`"]),
    rows,
  ]).toEqual([[], [], [true, true]]);
});

it("says throws", () => {
  const pages = [
    ["docs/essentials/shared-state.md", "throws `CORE:OUTSIDE_SCENE_CONTEXT`", "can throw"],
    ["docs/fr/essentials/shared-state.md", "lève `CORE:OUTSIDE_SCENE_CONTEXT`", "peut lever"],
    ["docs/api/errors.md", "`useStore` of a scene store throws this code", "can throw this code"],
    ["docs/fr/api/errors.md", "`useStore` d'un store de scène lève ce code", "peut lever ce code"],
  ] as const;
  expect(
    pages.map(([file, says, never]) => [
      file,
      prose(file).includes(says),
      prose(file).includes(never),
    ]),
  ).toEqual(pages.map(([file]) => [file, true, false]));
});

it("typed form and await using", () => {
  expect([
    missing("docs/advanced/async-context.md", [
      "`self.onEnter` under any name of the argument, or `onEnter` destructured from it",
      "It is not followed when the build cannot be sure",
      "`await using` works too: the code after the block has the context.",
      "A release has none, from its first line, so read what it needs before.",
    ]),
    missing("docs/fr/advanced/async-context.md", [
      "`self.onEnter` quel que soit le nom de l'argument, ou `onEnter` tiré de lui",
      "Il n'est pas suivi quand le build ne peut pas être sûr",
      "`await using` fonctionne aussi : le code après le bloc a le contexte.",
      "Une libération n'en a aucun, dès sa première ligne : lisez avant ce dont elle a besoin.",
    ]),
  ]).toEqual([[], []]);
});

it("pipeline row", () => {
  const rows = ["docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"].map(
    (file) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8");
      const row = page.split("\n").find((line) => line.startsWith("| `gwen:async-context` |"));
      return ["`self.onEnter`", "`await using`"].filter((word) => !row?.includes(word));
    },
  );
  expect(rows).toEqual([[], []]);
});
