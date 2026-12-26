/**
 * The physics API pages, English and French, filter a query with `groups` only: no `layer`, no
 * `mask`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (page: string): string => readFileSync(path.join(repoRoot, page), "utf8");

const QUERIES =
  /\b(queryRadius|queryRect|pointQuery|castRay|castShape|overlapShape|projectPoint|useRaycast|useShapeCast|useOverlap)\(/g;

/** The text between the parenthesis that opens at `from` and the one that closes it. */
function argumentsAt(code: string, from: number): string {
  let depth = 1;
  let end = from;
  for (; end < code.length && depth > 0; end++) {
    if (code[end] === "(") depth++;
    if (code[end] === ")") depth--;
  }
  return code.slice(from, end - 1);
}

/** The query calls of the code blocks of `text` that pass `layer` or `mask`. */
const filtered = (text: string): string[] =>
  text
    .split("```")
    .filter((_, i) => i % 2 === 1)
    .flatMap((code) =>
      [...code.matchAll(QUERIES)]
        .map((call) => `${call[0]}${argumentsAt(code, call.index + call[0].length)})`)
        .filter((call) => /\b(layer|mask)\b/.test(call)),
    );

/** The text of the section `### QueryFilter` of `text`, up to the next heading. */
const queryFilter = (text: string): string =>
  text.split("\n### QueryFilter\n")[1]?.split("\n## ")[0]?.split("\n### ")[0] ?? "";

// The 2D pages still name the `layer` a collider had: a later part rewrites them.
const LANGUAGES = [
  {
    root: "docs",
    says: {
      "2d": "A collider with no `group` and no `layer` is in every group: a query that names a group sees it.",
      "3d": "A collider with no `group` is in every group: a query that names a group sees it.",
    },
    never: ["`layer` still applies", "instead of `mask`", "both fields default"],
  },
  {
    root: "docs/fr",
    says: {
      "2d": "Un collider sans `group` ni `layer` est dans tous les groupes : une requête qui nomme un groupe le voit.",
      "3d": "Un collider sans `group` est dans tous les groupes : une requête qui nomme un groupe le voit.",
    },
    never: ["`layer` s'applique toujours", "à la place de `mask`", "les deux champs valent"],
  },
];

describe("physics API pages on the filter of a query", () => {
  it("the physics API pages filter a query with groups only", () => {
    const found = LANGUAGES.flatMap(({ root, says, never }) =>
      (["2d", "3d"] as const).map((dim) => {
        const page = `${root}/api/physics${dim}.md`;
        const text = read(page);
        return {
          page,
          calls: filtered(text),
          says: text.includes(says[dim]),
          stale: never.filter((phrase) => text.includes(phrase)),
          // Only the 2D pages have the section.
          filterSection: dim === "3d" || queryFilter(text).includes("`groups`"),
        };
      }),
    );

    expect(found).toEqual(
      found.map(({ page }) => ({ page, calls: [], says: true, stale: [], filterSection: true })),
    );
    expect(found).toHaveLength(4);
  });
});
