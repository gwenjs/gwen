import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

/** The text with every run of white space made one space, so a sentence may wrap on the page. */
const flat = (file: string): string => textOf(file).replace(/\s+/g, " ");

describe("the order of a navigation in the pages", () => {
  it("scene-navigation pages say the target is built before the leave, EN and FR", () => {
    expect({
      en: flat("docs/essentials/scene-navigation.md").includes(
        "The target is built before the current scene is left, in every build.",
      ),
      fr: flat("docs/fr/essentials/scene-navigation.md").includes(
        "La cible est construite avant que la scène courante soit quittée, dans tous les builds.",
      ),
    }).toEqual({ en: true, fr: true });
  });

  it("scenes pages say a same-scene re-entry leaves first, EN and FR", () => {
    expect({
      en: flat("docs/essentials/scenes.md").includes(
        "A same-scene re-entry leaves first: `onExit` runs, then the factory, then `onEnter`.",
      ),
      fr: flat("docs/fr/essentials/scenes.md").includes(
        "Une ré-entrée dans la même scène quitte d'abord : `onExit` s'exécute, puis la factory, puis `onEnter`.",
      ),
    }).toEqual({ en: true, fr: true });
  });
});
