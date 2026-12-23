/** @file The prefab, actor pool and core API pages document `set.row` of a prefab `init`. EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const LANGS = ["en", "fr"] as const;
type Lang = (typeof LANGS)[number];

const GUIDE = {
  en: {
    file: "docs/essentials/prefabs.md",
    heading: "## Write a row in place with `set.row`",
    after: "## Spawn data with `init`",
    before: "## Start position with `set.at`",
  },
  fr: {
    file: "docs/fr/essentials/prefabs.md",
    heading: "## Écrire une ligne en place avec `set.row`",
    after: "## Données de spawn avec `init`",
    before: "## Position de départ avec `set.at`",
  },
} as const;

const POOL = {
  en: {
    file: "docs/advanced/actor-pool.md",
    heading: "## Spawn data without garbage",
    after: "## Actor Lifecycle with a Pool",
    before: "## Releasing from Within the Actor",
    solution: "## The Solution: `defineActorPool`",
  },
  fr: {
    file: "docs/fr/advanced/actor-pool.md",
    heading: "## Données de spawn sans déchet",
    after: "## Cycle de vie d'un acteur dans un pool",
    before: "## Se relâcher soi-même depuis l'acteur",
    solution: "## La solution : `defineActorPool`",
  },
} as const;

const API = { en: "docs/api/core.md", fr: "docs/fr/api/core.md" } as const;

function page(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The `## ` headings of a page, in order. */
function headings(file: string): string[] {
  return page(file)
    .split(/\r?\n/)
    .filter((line) => line.startsWith("## "));
}

/** The text under `heading`, up to the next `## `. Empty when the page has no such heading. */
function section(file: string, heading: string): string {
  const lines = page(file).split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start < 0) return "";
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

/** The section headings right around `heading`. */
function neighbours(file: string, heading: string): Array<string | undefined> {
  const all = headings(file);
  const at = all.indexOf(heading);
  return at < 0 ? [] : [all[at - 1], all[at + 1]];
}

function checkedFences(file: string, heading: string): Fence[] {
  return extractFences(section(file, heading), file).filter((fence) => fence.tag === "check");
}

/** Whether each sentence is in `text`, keyed by the sentence: a miss names itself. */
function holds(text: string, sentences: readonly string[]): Record<string, boolean> {
  const flat = text.replace(/\s+/g, " ");
  return Object.fromEntries(sentences.map((sentence) => [sentence, flat.includes(sentence)]));
}

function all(sentences: readonly string[]): Record<string, boolean> {
  return Object.fromEntries(sentences.map((sentence) => [sentence, true]));
}

function expectSentences(
  sections: Record<Lang, { file: string; heading: string }>,
  wanted: Record<Lang, readonly string[]>,
): void {
  for (const lang of LANGS) {
    const { file, heading } = sections[lang];
    expect(holds(section(file, heading), wanted[lang]), file).toEqual(all(wanted[lang]));
  }
}

it("set.row guide: its own section between init and set.at, one check fence", () => {
  for (const lang of LANGS) {
    const { file, heading, after, before } = GUIDE[lang];
    const fences = checkedFences(file, heading);
    expect(
      {
        neighbours: neighbours(file, heading),
        fences: fences.length,
        rowInInit: fences.map((fence) => /init:[\s\S]*set\.row\(/.test(fence.code)),
      },
      file,
    ).toEqual({ neighbours: [after, before], fences: 1, rowInInit: [true] });
  }
});

it("set.row guide: defaults, in place, mixes with set, many spawns", () => {
  expectSentences(GUIDE, {
    en: [
      "The row is pre-filled with the defaults.",
      "Write its fields in place.",
      "A field with no default holds no useful value: write it.",
      "`set.row` mixes with `set`: both write the same row.",
      "`set(Component, patch)` stays the usual form.",
      "Use `set.row` for many spawns per frame.",
    ],
    fr: [
      "La ligne est pré-remplie avec les valeurs par défaut.",
      "Écrivez ses champs en place.",
      "Un champ sans défaut n'a pas de valeur utile : écrivez-le.",
      "`set.row` se mélange avec `set` : les deux écrivent la même ligne.",
      "`set(Component, patch)` reste la forme habituelle.",
      "Utilisez `set.row` pour de nombreux spawns par frame.",
    ],
  });
});

it("set.row guide: dev checks a kept set", () => {
  expectSentences(GUIDE, {
    en: [
      "Never keep `set` or a row after `init` returns.",
      "In a dev build the check is complete: once `init` has returned, a kept `set` always throws [`CORE:PREFAB_INIT_ASYNC`](/api/errors#core-prefab-init-async), also in the `init` of a later spawn.",
      "In production, it may still write with no error in the `init` of a spawn two or more later.",
      "A row written late is not detected.",
    ],
    fr: [
      "Ne gardez jamais `set` ni une ligne après le retour d'`init`.",
      "Dans un build de développement, le contrôle est complet : après le retour d'`init`, un `set` gardé lève toujours [`CORE:PREFAB_INIT_ASYNC`](/fr/api/errors#core-prefab-init-async), aussi dans l'`init` d'un spawn suivant.",
      "En production, il peut encore écrire sans erreur dans l'`init` d'un spawn situé deux spawns ou plus après.",
      "Une ligne écrite en retard n'est pas détectée.",
    ],
  });
});

it("actor pool page: spawn data with set.row, the fence compiles", () => {
  for (const lang of LANGS) {
    const { file, heading, after, before } = POOL[lang];
    const fences = checkedFences(file, heading);
    expect(
      {
        neighbours: neighbours(file, heading),
        uses: fences.map((fence) =>
          ["defineActorPool(", "init:", "set.row("].filter((part) => fence.code.includes(part)),
        ),
        failures: checkFences(fences),
      },
      file,
    ).toEqual({
      neighbours: [after, before],
      uses: [["defineActorPool(", "init:", "set.row("]],
      failures: [],
    });
  }
});

/** The gated bytes per reused actor of an alloc path. */
function bytesPerActor(name: string): number {
  const parsed: unknown = JSON.parse(page("packages/core/bench/alloc-thresholds.json"));
  const found = /"bytesPerEntityFrame":(-?[\d.]+)/.exec(
    JSON.stringify(field(field(parsed, "paths"), name)),
  )?.[1];
  return found === undefined ? Number.NaN : Number(found);
}

function field(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.entries(value).find(([name]) => name === key)?.[1];
}

it("actor pool page: states the measured bound of set.row", () => {
  expect(bytesPerActor("pool.cycle.init.row")).toBe(0);
  expect(bytesPerActor("pool.cycle.init.patch")).toBeGreaterThan(0);
  expectSentences(POOL, {
    en: [
      "The alloc gate measures an actor with no callbacks, numeric fields and a reused props object.",
      "With `set.row`, a reused actor adds no bytes.",
      "A patch literal in `init` (`set(Position, { x: p.x })`) allocates for each actor.",
      "The engine frame itself still allocates a small fixed amount, with or without a pool.",
    ],
    fr: [
      "Le contrôle d'allocation mesure un acteur sans callback, avec des champs numériques et un objet de props réutilisé.",
      "Avec `set.row`, un acteur réutilisé n'ajoute aucun octet.",
      "Un littéral de patch dans `init` (`set(Position, { x: p.x })`) alloue pour chaque acteur.",
      "La frame du moteur alloue encore une petite quantité fixe, avec ou sans pool.",
    ],
  });
});

it("actor pool page: production init gate", () => {
  expectSentences(POOL, {
    en: [
      "The gate measures the two `init` rows, `set.row` and the patch, on a production build.",
      "A dev build allocates for each `init`.",
    ],
    fr: [
      "Le contrôle mesure les deux lignes d'`init`, `set.row` et le patch, sur un build de production.",
      "Un build de développement alloue pour chaque `init`.",
    ],
  });
});

/** The `definePrefab` entry of a core API page, up to the next heading of its level or above. */
function definePrefabEntry(file: string): string {
  const lines = page(file).split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{2,4} definePrefab\(/.test(line));
  if (start < 0) return "";
  const level = (lines[start] ?? "").indexOf(" ");
  const next = new RegExp(`^#{2,${level}} `);
  const end = lines.findIndex((line, index) => index > start && next.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

it("core API: the definePrefab entry names set.row", () => {
  const wanted = {
    en: [
      "`set.row(Component)` returns that row, filled with the defaults, to write in place.",
      "Do not keep the row after `init` returns.",
    ],
    fr: [
      "`set.row(Component)` retourne cette ligne, remplie avec les valeurs par défaut, à écrire en place.",
      "Ne gardez pas la ligne après le retour d'`init`.",
    ],
  };
  for (const lang of LANGS) {
    const file = API[lang];
    expect(holds(definePrefabEntry(file), wanted[lang]), file).toEqual(all(wanted[lang]));
  }
});

it("actor pool page: the reuse paragraph points to set.row", () => {
  const wanted = {
    en: {
      old: "It still allocates.",
      now: "What a reuse allocates per actor depends on your code: see [Spawn data without garbage](#spawn-data-without-garbage).",
    },
    fr: {
      old: "Elle alloue encore.",
      now: "Ce qu'une réutilisation alloue par acteur dépend de votre code : voir [Données de spawn sans déchet](#donnees-de-spawn-sans-dechet).",
    },
  };
  for (const lang of LANGS) {
    const { file, solution } = POOL[lang];
    const { old, now } = wanted[lang];
    expect(holds(section(file, solution), [old, now]), file).toEqual({ [old]: false, [now]: true });
  }
});
