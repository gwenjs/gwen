/**
 * @file The guide section on the modules a module brings, EN and FR: its place, its two examples
 * compiled against the real packages, the drifts they catch, its rules, and the API summary.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  {
    file: "docs/kit/custom-module.md",
    errorsPage: "docs/api/errors.md",
    optionalSlot: "optional slot",
    heading: "## Bring other modules",
    next: "## Contract Entries",
    summary: "## API Summary",
    failingPaths: "`fields` names every failing path:",
    rules: [
      "only returns data",
      "options, another module, or",
      "Only `optionalModule`",
      "name is public",
      "this time",
      "the only way",
      "is a type error",
      "can be named",
    ],
    brought: ["run before yours", "game wins over your module, which wins over the defaults"],
  },
  {
    file: "docs/fr/kit/custom-module.md",
    errorsPage: "docs/fr/api/errors.md",
    optionalSlot: "emplacement optionnel",
    heading: "## Apporter d'autres modules",
    next: "## Entrées de contrat {#contract-entries}",
    summary: "## Résumé de l'API",
    failingPaths: "`fields` nomme chaque chemin en échec :",
    rules: [
      "que renvoyer des données",
      "un autre module, ou",
      "Seul `optionalModule`",
      "est public",
      "cette fois",
      "le seul moyen",
      "une erreur de type",
      "peut s'appeler",
    ],
    brought: [
      "avant le vôtre",
      "jeu l'emporte sur votre module, qui l'emporte sur les valeurs par défaut",
    ],
  },
];

function read(file: string): string {
  return readFileSync(path.join(root, file), "utf8");
}

/** The text of one `## ` section, from its heading to the next one. Empty when it is absent. */
function section(file: string, heading: string): string {
  const lines = read(file).split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) return "";
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith("## "));
  return lines.slice(start, length === -1 ? undefined : start + 1 + length).join("\n");
}

/** The two fences of the section, after their paths and tags are checked. */
function examples(file: string, heading: string): { platformer: Fence; game: Fence } {
  const fences = extractFences(section(file, heading), file);
  expect(
    fences.map((fence) => [fence.sourcePath, fence.tag]),
    `${file}: the fences of the section`,
  ).toEqual([
    ["platformer.ts", "check"],
    ["game.ts", "check"],
  ]);
  const [platformer, game] = fences;
  if (platformer === undefined || game === undefined) throw new Error(`${file} lost a fence`);
  return { platformer, game };
}

/** `fence` with `from` replaced by `to`; `from` must occur once, so the edit is real. */
function drifted(fence: Fence, from: string, to: string): Fence {
  expect(fence.code.split(from), `${fence.file}: ${from}`).toHaveLength(2);
  return { ...fence, code: fence.code.replace(from, to) };
}

/** The compile failures of the examples of a page, with one edit of `game.ts`. */
function driftFailures(file: string, heading: string, from: string, to: string): string[] {
  const { platformer, game } = examples(file, heading);
  return checkFences([platformer, drifted(game, from, to)]).map((failure) => failure.message);
}

/** The section without its fences, on one line. */
function prose(text: string): string {
  return text.replace(/^```[\s\S]*?^```$/gm, "").replace(/\s+/g, " ");
}

describe("the guide of the brought modules", () => {
  it("the section is there", () => {
    for (const { file, heading, next } of PAGES) {
      const headings = read(file)
        .split("\n")
        .filter((line) => line.startsWith("## "));
      const before = headings[headings.indexOf(next) - 1];
      expect(before, `${file}: the section before ${next}`).toBe(heading);
      examples(file, heading);
    }
  });

  it("the examples compile", () => {
    for (const { file, heading } of PAGES) {
      const { platformer, game } = examples(file, heading);
      expect(checkFences([platformer, game]).map((failure) => failure.message)).toEqual([]);
    }
  });

  it("a wrong slot name is a type error", () => {
    for (const { file, heading } of PAGES) {
      const failures = driftFailures(file, heading, "physics2d:", "physic2d:");
      expect(failures, file).toEqual([expect.stringContaining("'physic2d'")]);
    }
  });

  it("false on the required slot is a type error", () => {
    for (const { file, heading } of PAGES) {
      const from = "physics2d: { pixelsPerMeter: 50 }";
      const failures = driftFailures(file, heading, from, "physics2d: false");
      expect(failures, file).toEqual([expect.stringContaining("Type 'false' is not assignable")]);
    }
  });

  it("both sections state the rules", () => {
    for (const { file, heading, rules } of PAGES) {
      const text = prose(section(file, heading));
      const missing = rules.filter((rule) => !text.includes(rule));
      expect(missing, `${file}: rules the section does not state`).toEqual([]);
    }
  });

  it("brought rules in guides and README", () => {
    const [english] = PAGES;
    const texts = [
      ...PAGES.map(({ file, heading, brought }) => ({
        file,
        text: prose(section(file, heading)),
        brought,
      })),
      {
        file: "packages/kit/README.md",
        text: prose(read("packages/kit/README.md")),
        brought: english?.brought ?? [],
      },
    ];
    for (const { file, text, brought } of texts) {
      expect(
        {
          missing: brought.filter((rule) => !text.includes(rule)),
          stale: ["does not install", "n'installe pas"].filter((rule) => text.includes(rule)),
        },
        file,
      ).toEqual({ missing: [], stale: [] });
    }
  });

  it("the pages say what false removes", () => {
    const english = "`false` removes the module for your module only.";
    const french = "`false` retire le module pour votre module seulement.";
    for (const [file, sentence] of [
      ["docs/kit/custom-module.md", english],
      ["docs/fr/kit/custom-module.md", french],
      ["packages/kit/README.md", english],
    ] as const) {
      const text = prose(read(file));
      expect(
        {
          says: text.includes(sentence),
          stale: ["refuses an optional slot", "refuse un emplacement optionnel"].filter((rule) =>
            text.includes(rule),
          ),
        },
        file,
      ).toEqual({ says: true, stale: [] });
    }
  });

  it("the pages say the build names the lost items", () => {
    const said = [
      "A list is replaced, never merged: the build warns and names the items lost.",
      "Une liste est remplacée, jamais fusionnée : le build avertit et nomme les éléments perdus.",
    ];
    const missing = PAGES.filter(
      ({ file, heading }, index) => !prose(section(file, heading)).includes(said[index] ?? file),
    ).map(({ file }) => file);
    expect(missing).toEqual([]);
  });

  it("the pages give the slot package", () => {
    const given = PAGES.map(({ file, heading, errorsPage, optionalSlot }) => {
      const code = section(errorsPage, "### APP:PACKAGE_ISSUES {#app-package-issues}");
      return {
        file,
        example: examples(file, heading).platformer.code.includes(
          '{ package: "@gwenjs/camera-core" }',
        ),
        errors: code.includes(optionalSlot),
      };
    });
    expect(given).toEqual(PAGES.map(({ file }) => ({ file, example: true, errors: true })));
  });

  it("the API summaries list modules", () => {
    for (const { file, summary, failingPaths } of PAGES) {
      const text = section(file, summary);
      expect(text, `${file}: the signature`).toContain("modules?(options");
      const line = text.split("\n").find((each) => each.includes(failingPaths)) ?? "";
      const [list = ""] = line.slice(line.indexOf(failingPaths) + failingPaths.length).split(". ");
      const names = [...list.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
      expect(names, `${file}: the failing paths`).toEqual(
        expect.arrayContaining(["meta.name", "modules", "defaults.modules"]),
      );
    }
  });
});
