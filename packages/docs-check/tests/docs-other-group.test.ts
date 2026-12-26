/**
 * The composables and API pages, English and French, document `otherGroup` of a contact.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (page: string): string => readFileSync(path.join(repoRoot, page), "utf8");

/** The text under `heading`, up to the next heading of its level or above. */
const section = (page: string, heading: string): string =>
  read(page)
    .split(`\n${heading}\n`)[1]
    ?.split(/\n#{2,3} /)[0] ?? "";

const COMPARED = "contact.otherGroup === Groups.enemy";

const LANGUAGES = [
  {
    root: "docs",
    headings: ["### Contacts", "## Collision groups"],
    stale: "A production build has plain fields and no check.",
  },
  {
    root: "docs/fr",
    headings: ["### Contacts", "## Groupes de collision"],
    stale: "Une build de production a des champs simples et aucune vérification.",
  },
];

describe("the pages on otherGroup", () => {
  it("other group pages", () => {
    const found = LANGUAGES.map(({ root, headings, stale }) => {
      const core = read(`${root}/api/physics-core.md`);
      return {
        root,
        composables: ["2d", "3d"].flatMap((dim) =>
          headings.map((heading) =>
            section(`${root}/physics/physics${dim}-composables.md`, heading).includes(COMPARED),
          ),
        ),
        row: core.includes("\n| `otherGroup` | `PhysicsGroup \\| undefined` |"),
        stale: core.includes(stale),
        api: ["2d", "3d"].map((dim) =>
          read(`${root}/api/physics${dim}.md`).includes("`otherGroup`"),
        ),
      };
    });

    expect(found).toEqual(
      LANGUAGES.map(({ root }) => ({
        root,
        composables: [true, true, true, true],
        row: true,
        stale: false,
        api: [true, true],
      })),
    );
  });
});
