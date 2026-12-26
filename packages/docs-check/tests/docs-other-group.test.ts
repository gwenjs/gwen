/** The composables and API pages, English and French, document `otherGroup` of a contact. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (page: string): string => readFileSync(path.join(repoRoot, page), "utf8");

/** The text under `heading`, up to the next heading of level 2 or 3. */
const section = (page: string, heading: string): string =>
  read(page)
    .split(`\n${heading}\n`)[1]
    ?.split(/\n#{2,3} /)[0] ?? "";

/** Each language: its folder, its groups heading, and the sentence that is no longer true. */
const LANGUAGES = [
  ["docs", "## Collision groups", "A production build has plain fields and no check."],
  ["docs/fr", "## Groupes de collision", "a des champs simples et aucune vérification."],
] as const;

describe("the pages on otherGroup", () => {
  it("other group pages", () => {
    const wrong: string[] = [];
    for (const [root, groups, stale] of LANGUAGES) {
      const core = read(`${root}/api/physics-core.md`);
      const row = "\n| `otherGroup` | `PhysicsGroup \\| undefined` |";
      if (!core.includes(row) || core.includes(stale)) wrong.push(`${root}/api/physics-core.md`);
      for (const dim of ["2d", "3d"]) {
        const api = `${root}/api/physics${dim}.md`;
        if (!read(api).includes("`otherGroup`")) wrong.push(api);
        const page = `${root}/physics/physics${dim}-composables.md`;
        for (const heading of ["### Contacts", groups]) {
          const compared = "contact.otherGroup === Groups.enemy";
          if (!section(page, heading).includes(compared)) wrong.push(`${page} ${heading}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
