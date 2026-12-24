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
      "`for await` is not covered yet",
    ]),
    missing(fr, [
      "Le contexte est là dans chaque partie du handler, pas pendant qu'il attend.",
      "un timer qui se déclenche pendant que le handler attend",
      "lève `CORE:OUTSIDE_SCENE_CONTEXT`",
      "`for await` n'est pas encore couvert",
    ]),
    [en, fr].filter((file) => prose(file).includes("executeAsync")),
  ]).toEqual([[], [], []]);
});

it("one limit left", () => {
  const pages = [
    [
      "docs/advanced/async-context.md",
      ["One limit:", "`for await` is not covered yet"],
      /stays? current/,
    ],
    [
      "docs/fr/advanced/async-context.md",
      ["Une limite :", "`for await` n'est pas encore couvert"],
      /rester? actif/,
    ],
  ] as const;
  expect(
    pages.map(([file, says, never]) => [file, missing(file, says), never.test(prose(file))]),
  ).toEqual(pages.map(([file]) => [file, [], false]));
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
