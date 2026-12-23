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

/** The prose sentences of a page, fences left out, each on one line. */
function sentencesOf(file: string): string[] {
  const prose = textOf(file).replace(/^(`{3,}|~{3,})[\s\S]*?^\1\s*$/gm, "");
  return prose
    .split(/\n{2,}/)
    .flatMap((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").split(/(?<=[.!?])\s+/))
    .map((sentence) => sentence.trim());
}

/** The sentences of `file` that hold every word of `words`. */
function holding(file: string, words: readonly string[]): string[] {
  return sentencesOf(file).filter((sentence) => words.every((word) => sentence.includes(word)));
}

describe("zones and actor pool pages", () => {
  it("the zones pages say unload gives pooled actors back to their pool", () => {
    const found = [
      holding("docs/essentials/zones.md", [
        "unload",
        "pooled",
        "back to its pool",
        "`onRelease`",
        "`onDestroy`",
      ]),
      holding("docs/fr/essentials/zones.md", [
        "déchargement",
        "pool",
        "rend",
        "`onRelease`",
        "`onDestroy`",
      ]),
    ].map((sentences) => sentences.length);
    expect(found).toEqual([1, 1]);
  });

  it("the zones pages say a released pooled actor is no longer the zone's", () => {
    const found = [
      holding("docs/essentials/zones.md", [
        "pooled actor",
        "released",
        "life of the zone",
        "no longer the zone's",
      ]),
      holding("docs/fr/essentials/zones.md", [
        "acteur",
        "pool",
        "libéré",
        "vie de la zone",
        "n'est plus à la zone",
      ]),
    ].map((sentences) => sentences.length);
    expect(found).toEqual([1, 1]);
  });

  it("the actor-pool pages say a pooled actor destroyed elsewhere frees its slot", () => {
    const found = [
      holding("docs/advanced/actor-pool.md", [
        "active pooled actor",
        "destroyed elsewhere",
        "frees its slot",
      ]),
      holding("docs/fr/advanced/actor-pool.md", [
        "acteur actif d'un pool",
        "détruit ailleurs",
        "libère son slot",
      ]),
    ].map((sentences) => sentences.length);
    expect(found).toEqual([1, 1]);
  });
});
