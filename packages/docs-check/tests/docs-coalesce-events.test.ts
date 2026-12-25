/**
 * @file `coalesceEvents` has no effect: the 2D docs, the physics2d README and the JSDoc say so, and
 * give the limit of `dedupeContactsByPair`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function page(file: string): string {
  return read(file).replace(/\s+/g, " ");
}

/** The text of the JSDoc block right above `declaration`, or "" when it has none. */
function jsdoc(file: string, declaration: string): string {
  const source = read(file);
  const before = source.slice(0, source.indexOf(declaration)).trimEnd();
  if (!before.endsWith("*/")) return "";
  return before
    .slice(before.lastIndexOf("/**"))
    .replace(/\n\s*\* ?/g, " ")
    .replace(/\s+/g, " ");
}

const EN = {
  pages: ["docs/physics/physics2d-composables.md", "docs/api/physics2d.md"],
  noEffect: "`coalesceEvents` has no effect today: every event is given.",
  limit: [
    "can start or end the same pair more than once in one step",
    "keeps the first event of each kind: `end, start, end` gives `end, start`",
    "compares collider ids only, so two pairs of bodies with the same ids count as one pair",
    "react once per pair, never to know whether two bodies still touch",
    "the last event of that pair in the full list",
  ],
  list: "the last event of that pair in the full list (`getCollisionContacts()`) tells that. Each contact of that list holds `entityA` and `entityB`: there, a pair is both entities and both collider ids.",
};

const FR = {
  pages: ["docs/fr/physics/physics2d-composables.md", "docs/fr/api/physics2d.md"],
  noEffect: "`coalesceEvents` n'a aucun effet aujourd'hui : tous les événements sont donnés.",
  limit: [
    "peut démarrer ou terminer la même paire plus d'une fois en un pas",
    "garde le premier événement de chaque sorte : `end, start, end` donne `end, start`",
    "compare seulement les ids de collider : deux paires de corps avec les mêmes ids comptent pour une seule paire",
    "réagir une fois par paire, jamais pour savoir si deux corps se touchent encore",
    "le dernier événement de cette paire dans la liste complète",
  ],
  list: "le dernier événement de cette paire dans la liste complète (`getCollisionContacts()`). Chaque contact de cette liste porte `entityA` et `entityB` : une paire y est faite des deux entités et des deux ids de collider.",
};

const OPTION_ROWS = [
  {
    file: "docs/physics/physics2d-composables.md",
    row: "| `coalesceEvents` | `boolean` | `true` | No effect today: every event is given |",
  },
  {
    file: "docs/fr/physics/physics2d-composables.md",
    row: "| `coalesceEvents` | `boolean` | `true` | Sans effet aujourd'hui : tous les événements sont donnés |",
  },
];

const KEPT =
  "A very fast body that crosses a sensor can start or end the same pair more than once in one step. Only the first event of each kind is kept: `end, start, end` gives `end, start`. Use the result to react once per pair, never to know whether two bodies still touch: the last event of that pair in the full list tells that.";

describe("2D docs — coalesceEvents has no effect", () => {
  it("the four 2D pages say coalesceEvents has no effect", () => {
    for (const { pages, noEffect } of [EN, FR]) {
      for (const file of pages) {
        expect(page(file), file).toContain(noEffect);
        expect(page(file), file).not.toMatch(/\bmerg|\bfusionn/i);
      }
    }
    for (const { file, row } of OPTION_ROWS) {
      expect(page(file), file).toContain(row);
    }
  });

  it("the physics2d README does not set coalesceEvents", () => {
    const readme = page("packages/physics2d/README.md");
    expect(readme).not.toMatch(/coalesceEvents\s*:/);
    expect(readme).toContain("`coalesceEvents?: boolean` (no effect today: every event is given)");
  });

  it("the four 2D pages give the limit of dedupeContactsByPair", () => {
    for (const { pages, limit } of [EN, FR]) {
      for (const file of pages) {
        for (const sentence of limit) {
          expect(page(file), file).toContain(sentence);
        }
      }
    }
  });

  it("the four 2D pages read the last event in the list that holds the entities", () => {
    for (const { pages, list } of [EN, FR]) {
      for (const file of pages) {
        expect(page(file), file).toContain(list);
      }
    }
  });

  it("the 2D dedupe JSDoc gives the limit and the collider id key", () => {
    const doc = jsdoc(
      "packages/physics2d/src/helpers/contact.ts",
      "export function dedupeContactsByPair",
    );
    expect(doc).toContain(KEPT);
    expect(doc).toContain(
      "keyed on the collider ids only, not on the entities: two pairs of bodies with the same ids count as one pair.",
    );
    expect(doc).not.toContain("coalesceEvents");
  });

  it("the physics-core dedupe JSDoc gives the limit", () => {
    const doc = jsdoc(
      "packages/physics-core/src/contact-helpers.ts",
      "export function dedupeContactsByPair",
    );
    expect(doc).toContain(KEPT);
    expect(doc).not.toContain("collider ids only");
  });

  it("the coalesceEvents JSDoc says it has no effect", () => {
    const doc = jsdoc("packages/physics-core/src/types.ts", "coalesceEvents?: boolean;");
    expect(doc).toContain("No effect today: every contact event is given.");
  });
});
