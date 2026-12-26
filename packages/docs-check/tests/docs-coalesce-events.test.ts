/**
 * @file `coalesceEvents` merges the contact events of one physics step per pair of colliders: the
 * 2D docs, the 3D API pages, the physics2d README and the JSDoc say so, and give the limit of
 * `dedupeContactsByPair` with `coalesceEvents: false`.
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
  merged:
    "`coalesceEvents` is on by default. In one physics step, the events of one pair of colliders are merged: the first one is kept, and the last one when it is of the other kind. So `end, start, end` gives `end`. `onContact` runs at the starts that are left, and `onContactEnd` at the ends. `coalesceEvents: false` gives each crossing.",
  crossing:
    "With `coalesceEvents: false`, a very fast body that crosses a sensor can start or end the same pair more than once in one step.",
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
  merged:
    "`coalesceEvents` est actif par défaut. En un pas de physique, les événements d'une paire de colliders sont fusionnés : le premier est gardé, et le dernier quand il est de l'autre sorte. Ainsi `end, start, end` donne `end`. `onContact` s'exécute aux débuts qui restent, et `onContactEnd` aux fins. `coalesceEvents: false` donne chaque traversée.",
  crossing:
    "Avec `coalesceEvents: false`, un corps très rapide qui traverse un capteur peut démarrer ou terminer la même paire plus d'une fois en un pas.",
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
    row: "| `coalesceEvents` | `boolean` | `true` | Merges the events of one pair of colliders in one physics step: the first, and the last one when it is of the other kind. `false` gives each crossing |",
  },
  {
    file: "docs/fr/physics/physics2d-composables.md",
    row: "| `coalesceEvents` | `boolean` | `true` | Fusionne les événements d'une paire de colliders en un pas de physique : le premier, et le dernier quand il est de l'autre sorte. `false` donne chaque traversée |",
  },
];

const KEPT =
  "very fast body that crosses a sensor can start or end the same pair more than once in one step. Only the first event of each kind is kept: `end, start, end` gives `end, start`. Use the result to react once per pair, never to know whether two bodies still touch: the last event of that pair in the full list tells that.";

describe("2D docs — coalesceEvents has no effect", () => {
  it("the physics2d README does not set coalesceEvents", () => {
    const readme = page("packages/physics2d/README.md");
    expect(readme).not.toMatch(/coalesceEvents\s*:/);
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
  });

  it("the physics-core dedupe JSDoc gives the limit", () => {
    const doc = jsdoc(
      "packages/physics-core/src/contact-helpers.ts",
      "export function dedupeContactsByPair",
    );
    expect(doc).toContain(KEPT);
    expect(doc).not.toContain("collider ids only");
  });
});

/** The text of the `onContact` section of a 3D API page. */
function onContactSection(file: string): string {
  const after = read(file).split("#### onContact(")[1] ?? "";
  return (after.split("\n#### ")[0] ?? "").replace(/\s+/g, " ");
}

const PAGES_3D = [
  {
    file: "docs/api/physics3d.md",
    merged: EN.merged,
    row: "| `coalesceEvents` | `boolean` | `true` | Merges the events of one pair of colliders in one physics step: the first, and the last one when it is of the other kind. `false` gives each crossing |",
    field:
      "coalesceEvents?: boolean // merges per pair of colliders and per step; false: each crossing",
    paragraph:
      "With `coalesceEvents: false`, a very fast body that crosses a sensor can start or end the same pair more than once in one step. `dedupeContactsByPair`, from `@gwenjs/physics3d`, keeps the first event of each kind: `end, start, end` gives `end, start`. This 3D helper compares both entities and both collider ids. Use it to react once per pair, never to know whether two bodies still touch. Only the last event of that pair in the full list (`getCollisionContacts()`) tells that. Read that list after the physics step: inside a collision or sensor handler it is empty.",
    stale: "collider ids only",
  },
  {
    file: "docs/fr/api/physics3d.md",
    merged: FR.merged,
    row: "| `coalesceEvents` | `boolean` | `true` | Fusionne les événements d'une paire de colliders en un pas de physique : le premier, et le dernier quand il est de l'autre sorte. `false` donne chaque traversée |",
    field:
      "coalesceEvents?: boolean // fusion par paire de colliders et par pas ; false : chaque traversée",
    paragraph:
      "Avec `coalesceEvents: false`, un corps très rapide qui traverse un capteur peut démarrer ou terminer la même paire plus d'une fois en un pas. `dedupeContactsByPair`, de `@gwenjs/physics3d`, garde le premier événement de chaque sorte : `end, start, end` donne `end, start`. Ce helper 3D compare les deux entités et les deux ids de collider. Servez-vous-en pour réagir une fois par paire, jamais pour savoir si deux corps se touchent encore. Pour le savoir, lisez le dernier événement de cette paire dans la liste complète (`getCollisionContacts()`). Lisez cette liste après le pas de physique : dans un handler de collision ou de capteur, elle est vide.",
    stale: "seulement les ids de collider",
  },
];

describe("3D API page — coalesceEvents has no effect", () => {
  it("the two 3D pages do not set coalesceEvents in the config example", () => {
    for (const { file } of PAGES_3D) {
      // The fenced examples only: the text names `coalesceEvents: false`.
      expect(
        read(file)
          .match(/^```[\s\S]*?^```/gm)
          ?.join("\n"),
        file,
      ).not.toMatch(/coalesceEvents\s*:/);
    }
  });

  it("the two 3D pages give the limit of dedupeContactsByPair", () => {
    for (const { file, paragraph, stale } of PAGES_3D) {
      expect(onContactSection(file), file).toContain(paragraph);
      expect(page(file), file).not.toContain(stale);
    }
  });
});

/** No sentence left that says the option does nothing. */
const NO_EFFECT = /every event is given|tous les événements sont donnés/;

describe("docs — what coalesceEvents merges", () => {
  it("the 2D pages and README say what coalesceEvents merges", () => {
    for (const { pages, merged } of [EN, FR]) {
      for (const file of pages) {
        expect(page(file), file).toContain(merged);
        expect(page(file), file).not.toMatch(NO_EFFECT);
      }
    }
    for (const { file, row } of OPTION_ROWS) {
      expect(page(file), file).toContain(row);
    }
    expect(page("packages/physics2d/README.md")).toContain(
      "`coalesceEvents?: boolean` (on by default: in one physics step, a pair of colliders keeps its first event, and the last one when it is of the other kind; `false` gives each crossing)",
    );
  });

  it("the dedupe limit is told for coalesceEvents false", () => {
    for (const { pages, crossing } of [EN, FR]) {
      for (const file of pages) {
        expect(page(file), file).toContain(crossing);
      }
    }
    for (const file of [
      "packages/physics2d/src/helpers/contact.ts",
      "packages/physics-core/src/contact-helpers.ts",
    ]) {
      expect(jsdoc(file, "export function dedupeContactsByPair"), file).toContain(
        `With \`coalesceEvents: false\`, a ${KEPT}`,
      );
    }
  });

  it("the 3D pages and JSDoc say what coalesceEvents merges", () => {
    for (const { file, row, field, merged } of PAGES_3D) {
      expect(onContactSection(file), file).toContain(merged);
      expect(page(file), file).toContain(row);
      expect(page(file), file).toContain(field);
      expect(page(file), file).not.toMatch(NO_EFFECT);
    }
    expect(jsdoc("packages/physics-core/src/types.ts", "coalesceEvents?: boolean;")).toContain(
      "Merges the contact events of one physics step, per pair of colliders: the first one is kept, and the last one when it is of the other kind. `false` gives each crossing. Default `true`.",
    );
    const exported = jsdoc(
      "packages/physics3d/src/plugin/wasm-exports.generated.ts",
      "physics3d_set_event_coalescing(enabled: boolean)",
    );
    expect(exported).toContain(
      "per pair of colliders and per step, the first event stays, and the last one when it is of the other kind",
    );
    expect(exported).not.toContain("entity_a");
  });

  it("the coalesced JSDocs of the 2D batch tell the truth", () => {
    expect(jsdoc("packages/physics2d/src/types/api.ts", "getCollisionEventsBatch(")).toContain(
      "`coalesced` changes nothing: the events are merged at the physics step, by the `coalesceEvents` option of the plugin, and a read cannot undo it.",
    );
    const field = jsdoc("packages/physics2d/src/types/events.ts", "coalesced: boolean;");
    expect(field).toContain("an event was merged since the previous successful read");
  });
});
