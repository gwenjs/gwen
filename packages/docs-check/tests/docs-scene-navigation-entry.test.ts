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

/** The sentence each scenes page holds, EN and FR. */
const ENTRY_EN =
  "What `onEnter` registers ends when the scene is left, put to sleep or stopped, after `onExit`, in every build.";
const ENTRY_FR =
  "Ce que `onEnter` enregistre prend fin quand la scène est quittée, mise en veille ou arrêtée, après `onExit`, dans tous les builds.";

/** A page and a text, as `[file, text]`. */
type PageClaim = readonly [file: string, text: string];

/** What each page must say. */
const MUST_SAY: readonly PageClaim[] = [
  ["docs/essentials/scenes.md", ENTRY_EN],
  ["docs/essentials/scene-navigation.md", ENTRY_EN],
  ["docs/fr/essentials/scenes.md", ENTRY_FR],
  ["docs/fr/essentials/scene-navigation.md", ENTRY_FR],
  ["docs/essentials/scenes.md", "`onExit` runs on every router leave and at `engine.stop()`"],
  [
    "docs/fr/essentials/scenes.md",
    "`onExit` s'exécute à chaque sortie du routeur et à `engine.stop()`",
  ],
];

/** What no page may say any more. */
const MUST_NOT_SAY: readonly PageClaim[] = [
  ["docs/kit/custom-plugin.md", "`onCleanup` is a no-op when called from `onEnter`"],
  [
    "docs/fr/kit/custom-plugin.md",
    "`onCleanup` est un no-op lorsqu'il est appelé depuis `onEnter`",
  ],
  ["docs/essentials/scenes.md", "It never runs at `engine.stop()`."],
  ["docs/fr/essentials/scenes.md", "Il ne s'exécute jamais à `engine.stop()`."],
];

/** The `file: text` rows of `claims` whose text is in (`present`) or absent from its page. */
function rows(claims: readonly PageClaim[], present: boolean): string[] {
  return claims
    .filter(([file, text]) => textOf(file).includes(text) === present)
    .map(([file, text]) => `${file}: ${text.slice(0, 40)}`);
}

describe("scene entry scope pages", () => {
  it("onEnter entry scope is documented in EN and FR and the no-op claim and the onExit-never-at-stop claim are gone", () => {
    expect({ missing: rows(MUST_SAY, false), stale: rows(MUST_NOT_SAY, true) }).toEqual({
      missing: [],
      stale: [],
    });
  });
});
