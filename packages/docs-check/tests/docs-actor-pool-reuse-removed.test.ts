/** @file The docs tell that a pool reuse whose `init` writes a removed component throws. */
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

const CAUSE_EN =
  "At a spawn, the message names the component and the components the prefab holds, and nothing is created. In a pool reuse, `init` wrote a component the slot no longer has, because a previous life removed it: the message names the first one in prefab order, nothing is written and the slot is kept.";
const FIX_EN =
  "In a pool, do not remove prefab components from a pooled actor, or write this component in `onReset` after adding it back.";
const CAUSE_FR =
  "Au spawn, le message nomme le composant et ceux du prefab, et rien n'est créé. À la réutilisation d'un pool, `init` a écrit un composant que le slot n'a plus, car une vie précédente l'a retiré : le message nomme le premier dans l'ordre du prefab, rien n'est écrit et le slot est gardé.";
const FIX_FR =
  "Dans un pool, ne retirez pas les composants du prefab d'un acteur du pool, ou écrivez ce composant dans `onReset` après l'avoir rajouté.";

const PAGE_EN = [
  "After a reuse, the prefab rows the slot still holds (component defaults, prefab defaults, then `init`) and the pose (`set.at`, under the place) are those of a fresh spawn with the same props and place, and the 2D scale is the one of the place, else 1. One exception: a field with no default, on a component `init` does not write, keeps its last value. A prefab component removed during the previous life stays absent. Without `set.at` and without a place, the pose stays.",
  "If `init` writes a removed component, `acquire()` throws [`CORE:PREFAB_SET_UNKNOWN_COMPONENT`](/api/errors#core-prefab-set-unknown-component) before it writes anything: no callback runs, `stats()` does not change and the slot stays available. The slot is kept, so the next `acquire()` whose `init` writes that component throws again.",
];
const PAGE_FR = [
  "Après une réutilisation, les lignes du prefab que le slot porte encore (défauts des composants, défauts du prefab, puis `init`) et la pose (`set.at`, sous l'emplacement) sont celles d'un spawn neuf avec les mêmes props et le même emplacement, et l'échelle 2D est celle de l'emplacement, sinon 1. Une exception : un champ sans défaut, sur un composant que `init` n'écrit pas, garde sa dernière valeur. Un composant du prefab retiré pendant la vie précédente reste absent. Sans `set.at` et sans emplacement, la pose reste.",
  "Si `init` écrit un composant retiré, `acquire()` lève [`CORE:PREFAB_SET_UNKNOWN_COMPONENT`](/fr/api/errors#core-prefab-set-unknown-component) avant toute écriture : aucun callback ne s'exécute, `stats()` ne change pas et le slot reste disponible. Le slot est gardé : le prochain `acquire()` dont `init` écrit ce composant lève de nouveau.",
];

const THROWS =
  "@throws {GwenError} `CORE:PREFAB_SET_UNKNOWN_COMPONENT` when the `init` of a reuse writes a component a previous life removed from the slot. Nothing is written, no callback runs and the slot is kept: the next `acquire()` that writes it throws again.";

describe("actor pool docs — a reuse whose init writes a removed component", () => {
  it("the error table and pages tell the pool reuse case", () => {
    for (const file of ["packages/core/errors.table.json", "docs/api/errors.md"]) {
      expect(page(file), file).toContain(CAUSE_EN);
      expect(page(file), file).toContain(FIX_EN);
    }
    for (const file of ["packages/core/errors.table.json", "docs/fr/api/errors.md"]) {
      expect(page(file), file).toContain(CAUSE_FR);
      expect(page(file), file).toContain(FIX_FR);
    }
  });

  it("the actor pool page tells the refused reuse in EN and FR", () => {
    for (const sentence of PAGE_EN) {
      expect(page("docs/advanced/actor-pool.md")).toContain(sentence);
    }
    for (const sentence of PAGE_FR) {
      expect(page("docs/fr/advanced/actor-pool.md")).toContain(sentence);
    }
  });

  it("the acquire JSDoc declares the refused reuse", () => {
    const source = read("packages/core/src/actor/runtime/pool/types.ts");
    const end = source.indexOf("  acquire(...args");
    const doc = source
      .slice(source.lastIndexOf("/**", end), end)
      .replace(/\n\s*\* ?/g, " ")
      .replace(/\s+/g, " ");
    expect(doc).toContain(THROWS);
  });
});
