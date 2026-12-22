/** @file The prefabs and actors guides teach spawn data as the code behaves. EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const LANGS = ["en", "fr"] as const;
type Lang = (typeof LANGS)[number];

const PREFABS = { en: "docs/essentials/prefabs.md", fr: "docs/fr/essentials/prefabs.md" };
const ACTORS = { en: "docs/essentials/actors.md", fr: "docs/fr/essentials/actors.md" };
const ERRORS = { en: "docs/api/errors.md", fr: "docs/fr/api/errors.md" };

const USING = { en: "## Using a Prefab in an Actor", fr: "## Utiliser un prefab dans un acteur" };
const COMPOSING = { en: "## Composing Prefabs", fr: "## Composer des prefabs" };
const INIT = { en: "## Spawn data with `init`", fr: "## Données de spawn avec `init`" };
const SET_AT = {
  en: "## Start position with `set.at`",
  fr: "## Position de départ avec `set.at`",
};
const MET = { en: "## Errors you may meet", fr: "## Erreurs que vous pouvez rencontrer" };
const SUMMARY = { en: "## API Summary", fr: "## Résumé de l'API" };
const PROPS = { en: "## Props", fr: "## Props" };

const CODES = [
  "CORE:PREFAB_SET_UNKNOWN_COMPONENT",
  "CORE:PREFAB_INIT_ASYNC",
  "CORE:SPAWN_POSE_3D_UNAVAILABLE",
];

function lines(file: string): string[] {
  return readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
}

function flat(text: string): string {
  return text.replace(/\s+/g, " ");
}

/** The `## ` headings of a page, in order. */
function headings(file: string): string[] {
  return lines(file).filter((line) => line.startsWith("## "));
}

/** The lines from `heading` to the next `## ` line. Empty when absent. */
function section(file: string, heading: string): string {
  const all = lines(file);
  const start = all.indexOf(heading);
  if (start === -1) return "";
  const rest = all.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return [heading, ...(end === -1 ? rest : rest.slice(0, end))].join("\n");
}

function tsFences(file: string, heading: string): Fence[] {
  return extractFences(section(file, heading), file).filter((fence) => fence.language === "ts");
}

function missing(text: string, parts: readonly string[]): string[] {
  return parts.filter((part) => !text.includes(part));
}

/** `part(lang)` for both languages, keyed by language: a failure names its page. */
function both<T>(part: (lang: Lang) => T): Record<Lang, T> {
  return { en: part("en"), fr: part("fr") };
}

describe("data: prefabs guide", () => {
  it("data: actor spawned at a place", () => {
    const wanted = ["defineActor(EnemyPrefab, () => {", "enemy.spawn({ at: [400, 300] })"];
    expect(
      both((lang) => {
        const code = tsFences(PREFABS[lang], USING[lang]).map((fence) => fence.code);
        return {
          setPosition: code.filter((fence) => fence.includes("setPosition")).length,
          missing: missing(code.join("\n"), wanted),
        };
      }),
    ).toEqual(both(() => ({ setPosition: 0, missing: [] })));
  });

  it("data: Position is not the transform", () => {
    const wanted = {
      en: "A component you name `Position` is your own data: `set.at` and a place write the transform, not this component.",
      fr: "Un composant que vous nommez `Position` est votre propre donnée : `set.at` et un emplacement écrivent le transform, pas ce composant.",
    };
    expect(
      both((lang) => missing(flat(section(PREFABS[lang], USING[lang])), [wanted[lang]])),
    ).toEqual(both(() => []));
  });

  it("data: section order", () => {
    expect(
      both((lang) => {
        const all = headings(PREFABS[lang]);
        const at = all.indexOf(COMPOSING[lang]);
        return [all[at - 1], all[at], all[at + 1]];
      }),
    ).toEqual(both((lang) => [USING[lang], COMPOSING[lang], INIT[lang]]));
  });

  it("data: angle at first use", () => {
    const wanted = {
      en: [
        "The third number of `set.at` is an angle in radians, not z.",
        "](#start-position-in-3d-with-set-at3d)",
      ],
      fr: [
        "Le troisième nombre de `set.at` est un angle en radians, pas z.",
        "](#position-de-depart-en-3d-avec-set-at3d)",
      ],
    };
    const target = {
      en: "### Start position in 3D with `set.at3d`",
      fr: "### Position de départ en 3D avec `set.at3d`",
    };
    expect(
      both((lang) => {
        const text = section(PREFABS[lang], SET_AT[lang]);
        const before = flat(text.slice(0, text.indexOf("```")));
        return {
          missing: missing(before, wanted[lang]),
          target: lines(PREFABS[lang]).includes(target[lang]),
        };
      }),
    ).toEqual(both(() => ({ missing: [], target: true })));
  });

  it("data: place wins", () => {
    const wanted = {
      en: "An explicit place wins over `set.at`.",
      fr: "Un emplacement explicite l'emporte sur `set.at`.",
    };
    expect(
      both((lang) => flat(lines(PREFABS[lang]).join("\n")).split(wanted[lang]).length - 1),
    ).toEqual(both(() => 1));
  });

  it("data: errors table", () => {
    const header = { en: "| Error | Cause | Fix |", fr: "| Erreur | Cause | Correctif |" };
    const root = { en: "/api/errors", fr: "/fr/api/errors" };

    /** The `Cause.` and `Fix.` texts of one code on an errors page. */
    const source = (lang: Lang, code: string): { cause: string; fix: string } => {
      const all = lines(ERRORS[lang]);
      const start = all.findIndex((line) => line.startsWith(`### ${code} `));
      const rest = start === -1 ? [] : all.slice(start + 1);
      const end = rest.findIndex((line) => line.startsWith("### "));
      const text = flat(rest.slice(0, end === -1 ? rest.length : end).join("\n"));
      const [cause = "", fix = ""] = text.split(" Fix. ");
      return { cause, fix };
    };
    /** The sentences of a cell that the errors page does not hold. An empty cell is one. */
    const unsourced = (cell: string, text: string): string[] =>
      cell === ""
        ? ["(empty cell)"]
        : missing(
            text,
            cell.split(/(?<=\.)\s+/).map((sentence) => sentence.replace(/\.$/, "")),
          );

    const found = both((lang) => {
      const text = section(PREFABS[lang], MET[lang]);
      const all = headings(PREFABS[lang]);
      const rows = text.split("\n").filter((line) => line.startsWith("|"));
      return {
        next: all[all.indexOf(MET[lang]) + 1] ?? "",
        header: rows[0] ?? "",
        rows: CODES.map((code) => {
          const anchor = code.toLowerCase().replace(/[:_]/g, "-");
          const link = `[\`${code}\`](${root[lang]}#${anchor})`;
          const cells = (rows.find((row) => row.startsWith(`| ${link} |`)) ?? "")
            .split("|")
            .map((cell) => cell.trim());
          const entry = source(lang, code);
          return {
            code,
            cause: unsourced(cells[2] ?? "", entry.cause),
            fix: unsourced(cells[3] ?? "", entry.fix),
          };
        }),
      };
    });

    expect(found).toEqual(
      both((lang) => ({
        next: SUMMARY[lang],
        header: header[lang],
        rows: CODES.map((code) => ({ code, cause: [], fix: [] })),
      })),
    );
  });

  it("data: summary shows init", () => {
    expect(
      both((lang) =>
        section(PREFABS[lang], SUMMARY[lang])
          .split("\n")
          .some((line) => line.startsWith("| `definePrefab(components, { init })` |")),
      ),
    ).toEqual(both(() => true));
  });
});

describe("data: actors guide", () => {
  it("data: Props fence runs in order", async () => {
    const wanted = [
      "init: (p: EnemyProps, set) =>",
      "(props: EnemyProps & {",
      ".spawn({ hp: 50, speed: 2 }, { at: [10, 20] })",
      "useComponent(",
      "useTransform().world",
      "assert.deepEqual(order, ['init', 'factory', 'onStart'])",
      "assert.deepEqual(read, [2, 50, 10, 20])",
    ];
    const fences = both((lang) => tsFences(ACTORS[lang], PROPS[lang]));
    expect(
      both((lang) => ({
        tags: fences[lang].map((fence) => fence.tag),
        missing: missing(fences[lang].map((fence) => fence.code).join("\n"), wanted),
      })),
    ).toEqual(both(() => ({ tags: ["run"], missing: [] })));
    expect(fences.fr.map((fence) => fence.code)).toEqual(fences.en.map((fence) => fence.code));
    const all = LANGS.flatMap((lang) => fences[lang]);
    expect(checkFences(all)).toEqual([]);
    for (const fence of all) await runSnippet(fence.code, fence.file, fence.line);
  });

  it("data: spawn order list", () => {
    const sentences = {
      en: [
        "The props of `spawn()` reach the `init` of the prefab first.",
        "An actor takes the props type of its prefab, and may extend it with `&`.",
        "A throw in the guard or in `init` creates nothing.",
        "](#setup-vs-runtime)",
        "The factory reads the props as its argument, the values `init` wrote with `useComponent`, and the pose with `useTransform()`.",
      ],
      fr: [
        "Les props de `spawn()` arrivent d'abord à l'`init` du prefab.",
        "Un acteur prend le type des props de son prefab, et peut l'étendre avec `&`.",
        "Une erreur dans la garde ou dans `init` ne crée rien.",
        "](#setup-vs-runtime)",
        "La factory lit les props en argument, les valeurs écrites par `init` avec `useComponent`, et la pose avec `useTransform()`.",
      ],
    };
    const steps = {
      en: ["scope guard", "`init`", "entity", "component rows", "pose", "factory", "`onStart`"],
      fr: [
        "garde de portée",
        "`init`",
        "entité",
        "lignes de composants",
        "pose",
        "factory",
        "`onStart`",
      ],
    };
    expect(
      both((lang) => {
        const text = section(ACTORS[lang], PROPS[lang]);
        const items = text.split("\n").filter((line) => /^\d+\. /.test(line));
        return {
          missing: missing(flat(text), sentences[lang]),
          count: items.length,
          outOfPlace: steps[lang].filter(
            (step, index) =>
              !(items[index]?.startsWith(`${index + 1}. `) && items[index]?.includes(step)),
          ),
        };
      }),
    ).toEqual(both(() => ({ missing: [], count: 7, outOfPlace: [] })));
  });
});
