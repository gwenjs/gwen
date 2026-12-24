/** An `await` in a helper loses the scene store: the shared state page, EN and FR. */
import { expect, it } from "vitest";
import { checkFences } from "../src/snippets.js";
import { awaitExamples, scopesSection, type Lang } from "./helpers/shared-state-page.js";

/** The sentences of the rule that `lang`'s section does not hold. */
function missingRules(lang: Lang, rules: readonly string[]): string[] {
  const prose = scopesSection(lang).replace(/\s+/g, " ");
  return rules.filter((rule) => !prose.includes(rule));
}

it("the EN shared state page says an await in a helper loses the scene store", () => {
  expect(
    missingRules("en", [
      "An `await` in a helper loses the scene.",
      "After that `await`, a `useStore` in the helper, or the spawn of an actor that calls it, can throw `CORE:OUTSIDE_SCENE_CONTEXT`.",
      "- Write the `await` in `onEnter`.",
      "in the factory, write its async function directly inside `withAsyncContext(...)`, as for `onEnter`.",
      "A named function passed to it does not work.",
      "](/advanced/async-context)",
    ]),
  ).toEqual([]);
});

it("the FR shared state page says an await in a helper loses the scene store", () => {
  expect(
    missingRules("fr", [
      "Un `await` dans une fonction d'aide perd la scène.",
      "Après cet `await`, un `useStore` dans la fonction, ou le spawn d'un acteur qui l'appelle, peut lever `CORE:OUTSIDE_SCENE_CONTEXT`.",
      "- Écrivez l'`await` dans `onEnter`.",
      "dans la factory, écrivez sa fonction async directement dans `withAsyncContext(...)`, comme pour `onEnter`.",
      "Une fonction nommée qu'on lui passe ne marche pas.",
      "](/fr/advanced/async-context)",
    ]),
  ).toEqual([]);
});

interface Scene {
  readonly wrapped: boolean;
  /** The store value the scene writes. */
  readonly value: number;
  /** What `onEnter` awaits. */
  readonly awaited: readonly string[];
}

function readScenes(code: string): Scene[] {
  const scenes = code.matchAll(/^export const (\w+) = defineScene\("\1",[\s\S]*?^\}\);$/gm);
  return [...scenes].map(([block]) => {
    const onEnter = /onEnter\(async \(\) => \{([\s\S]*?)^ {2}\}\);$/m.exec(block)?.[1] ?? "";
    return {
      wrapped: block.includes("= withAsyncContext(async () => {"),
      value: Number(/run\.lives = (\d+);/.exec(onEnter)?.[1]),
      awaited: [...onEnter.matchAll(/await (\w+)\(\);/g)].map((found) => found[1] ?? ""),
    };
  });
}

it("the shared state example is the same checked code in EN and FR", () => {
  const en = awaitExamples("en");
  const fr = awaitExamples("fr");
  expect([en.length, fr.length], "page has no example").toEqual([1, 1]);
  expect(checkFences([...en, ...fr])).toEqual([]);

  const bare = (code: string): string => code.replace(/[ \t]*\/\/.*$/gm, "");
  const code = bare(en[0]?.code ?? "");
  expect(bare(fr[0]?.code ?? "")).toBe(code);

  expect(code).toContain('defineStore("run", () => ({ lives: 0 }), { scope: "scene" })');
  expect(code).toMatch(/defineActor\(\(\) => \{\n {2}seen\.push\(useStore\(Run\)\.lives\);/);
  expect(readScenes(code)).toEqual([
    { wrapped: false, value: 3, awaited: ["loadLevel"] },
    { wrapped: true, value: 5, awaited: ["build"] },
  ]);
}, 120_000);
