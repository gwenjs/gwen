import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The text of a repo file with its blanks folded, or "" when missing, so it fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
  } catch {
    return "";
  }
}

const STOP_EN =
  "`engine:stop` fires after every scene's `onExit`. It is awaited, and no listener can skip an `onExit`.";
const STOP_FR =
  "`engine:stop` se déclenche après chaque `onExit` de scène. Il est attendu, et aucun écouteur ne peut sauter un `onExit`.";

describe("the engine:stop docs", () => {
  it("docs say engine:stop fires after every scene onExit, EN and FR", () => {
    expect({
      en: textOf("docs/essentials/hooks.md").includes(STOP_EN),
      fr: textOf("docs/fr/essentials/hooks.md").includes(STOP_FR),
    }).toEqual({ en: true, fr: true });
  });
});
