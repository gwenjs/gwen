import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** One page: the four rows as words in reading order, and the texts of the old rows. */
const PAGES = [
  {
    file: "docs/api/physics-core.md",
    heading: "### Behaviour changes",
    rows: [
      ["`contact.entityA`", "`contact.entityB`", "->", "`other`"],
      ["second argument", "`entityId`", "->", "`onAnyContact"],
      ["`started: false`", "->", "`onContactEnd"],
      ["`onContact` on a sensor", "->", "`onEnter`", "`onExit`"],
    ],
    old: [
      "Registry callbacks receive",
      "Removing an `onContact` callback",
      "no longer throws `CORE:OUTSIDE_ACTOR_CONTEXT`",
      "`onContact` (3D) called inside an actor",
    ],
    kept: "A frame with no owned contact emits no `physics:collision`.",
  },
  {
    file: "docs/fr/api/physics-core.md",
    heading: "### Changements de comportement",
    rows: [
      ["`contact.entityA`", "`contact.entityB`", "->", "`other`"],
      ["second argument", "`entityId`", "->", "`onAnyContact"],
      ["`started: false`", "->", "`onContactEnd"],
      ["`onContact` sur un capteur", "->", "`onEnter`", "`onExit`"],
    ],
    old: [
      "Les callbacks du registre",
      "Retirer un callback `onContact`",
      "ne lève plus `CORE:OUTSIDE_ACTOR_CONTEXT`",
      "`onContact` (3D) appelé dans un acteur",
    ],
    kept: "Une frame sans contact possédé n'émet pas `physics:collision`.",
  },
];

/** True when `line` holds the words, each after the one before. */
function inOrder(line: string, words: readonly string[]): boolean {
  let from = 0;
  return words.every((word) => {
    const at = line.indexOf(word, from);
    from = at + word.length;
    return at >= 0;
  });
}

describe("physics-core contact migration", () => {
  it("Migration gives the four onContact changes, old to new, EN and FR", () => {
    for (const { file, heading, rows, old, kept } of PAGES) {
      const migration =
        readFileSync(path.join(root, file), "utf8").split("\n## Migration")[1] ?? "";
      const behaviour = migration.split(`\n${heading}`)[1]?.split("\n## ")[0] ?? "";
      const lines = behaviour.split("\n").filter((line) => line.startsWith("|"));
      const missing = rows.filter((words) => !lines.some((line) => inOrder(line, words)));
      expect({ file, missing }).toEqual({ file, missing: [] });
      const left = old.filter((text) => migration.includes(text));
      expect({ file, left }).toEqual({ file, left: [] });
      expect(behaviour, file).toContain(kept);
    }
  });
});
