/** The pages say, in English and in French, how to mix the groups of two tables in a 2D world. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

/** The full table of the guide: the crate meets the hero, the enemy and the ground of a kit. */
const FULL_TABLE = 'crate: [Kit.hero, Kit.enemy, Kit.ground, "crate"]';

const GUIDES = [
  {
    file: "docs/physics/physics2d-composables.md",
    title: "### Mix the groups of a package and of your game",
    rules: [
      "A link is not membership.",
      "A collider with no group meets every group.",
      "A world holds 32 groups, of any tables.",
      "Call `linkGroups` before the bodies are made.",
      "`setGroup` with the same group refreshes it.",
    ],
  },
  {
    file: "docs/fr/physics/physics2d-composables.md",
    title: "### Mélanger les groupes d'un paquet et de votre jeu",
    rules: [
      "Un lien n'est pas une appartenance.",
      "Un collider sans groupe touche tous les groupes.",
      "Un monde contient 32 groupes, toutes tables confondues.",
      "Appelez `linkGroups` avant de créer les corps.",
      "`setGroup` avec le même groupe le rafraîchit.",
    ],
  },
];

/** The guide of a 3D world: the headings and the rules of the 2D one. */
const GUIDES_3D = GUIDES.map((guide) => ({
  ...guide,
  file: guide.file.replace("physics2d", "physics3d"),
}));

/** What the 3D guide says of an empty query list, where a 2D one differs. */
const EMPTY_LIST = [
  "In a 3D world, a query with `groups: []` sees every collider. In a 2D world it sees none.",
  "Dans un monde 3D, une requête avec `groups: []` voit tous les colliders. Dans un monde 2D, elle n'en voit aucun.",
];

/** What each place said when only physics2d exported `linkGroups`. */
const TWO_D_ONLY = [
  ["packages/physics-core/README.md", "in 2D:"],
  ["docs/api/physics-core.md", "`@gwenjs/physics3d` does not"],
  ["docs/fr/api/physics-core.md", "pas `@gwenjs/physics3d`"],
] as const;

const NAMING_PAGES_3D = [
  "docs/api/physics3d.md",
  "docs/fr/api/physics3d.md",
  "packages/physics3d/README.md",
];

/** The one rule of both dimensions, on each page that states it. */
const WORLD_RULES = [
  ["docs/api/physics-core.md", "A world holds 32 groups, of any tables:"],
  ["docs/fr/api/physics-core.md", "Un monde accueille 32 groupes, de n'importe quelles tables :"],
  [
    "docs/physics/physics3d-composables.md",
    "A world can use several tables. It holds 32 groups in all, and the 33rd is refused.",
  ],
  [
    "docs/fr/physics/physics3d-composables.md",
    "Un monde peut utiliser plusieurs tables. Il contient 32 groupes en tout, et le 33e est refusé.",
  ],
] as const;

/** What the pages said when a 3D world held one table. */
const ONE_TABLE =
  /SECOND_COLLISION_TABLE|one table|qu'une table|une seule table|3D ignores|3D l'ignore/;

const NAMING_PAGES = [
  "docs/api/physics-core.md",
  "docs/fr/api/physics-core.md",
  "docs/api/physics2d.md",
  "docs/fr/api/physics2d.md",
  "packages/physics-core/README.md",
  "packages/physics2d/README.md",
];

/** The part of `file` under the heading `title`, up to the next heading of level 2 or 3. */
function part(file: string, title: string): string {
  const lines = read(file).split(/\r?\n/);
  const start = lines.indexOf(title);
  if (start === -1) return "";
  const end = lines.findIndex((line, at) => at > start && /^##?#? /.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

/** The JSDoc of `linkGroups` in the sources. */
function jsdoc(): string {
  const source = read("packages/physics-core/src/collision-groups.ts");
  const [before, after] = source.split("export function linkGroups(");
  return after === undefined ? "" : (before?.slice(before.lastIndexOf("/**")) ?? "");
}

describe("the pages on the groups of two tables", () => {
  it("the pages show how to mix two tables", () => {
    for (const { file, title, rules } of GUIDES) {
      expect(read(file), file).not.toContain("SECOND_COLLISION_TABLE");
      const text = part(file, title);
      const checked = extractFences(text, file).filter((fence) => fence.tag === "check");
      const shown = (needle: string) => checked.some((fence) => fence.code.includes(needle));
      expect({ file, kit: shown("crate: [Kit."), link: shown("linkGroups(") }).toEqual({
        file,
        kit: true,
        link: true,
      });
      expect([FULL_TABLE, ...rules].filter((rule) => !text.includes(rule))).toEqual([]);
    }
    expect(NAMING_PAGES.filter((file) => !read(file).includes("linkGroups"))).toEqual([]);
    const said = ["2D", "before the bodies", "setGroup"].filter((word) => !jsdoc().includes(word));
    expect(said).toEqual([]);
  });

  it("the 3D guide shows how to mix two tables", () => {
    for (const { file, title, rules } of GUIDES_3D) {
      const text = part(file, title);
      const checked = extractFences(text, file).filter(
        (fence) => fence.tag === "check" && fence.code.includes('from "@gwenjs/physics3d"'),
      );
      const shown = (needle: string) => checked.some((fence) => fence.code.includes(needle));
      expect({ file, kit: shown("crate: [Kit."), link: shown("linkGroups(") }).toEqual({
        file,
        kit: true,
        link: true,
      });
      expect([FULL_TABLE, ...rules].filter((rule) => !text.includes(rule))).toEqual([]);
    }
  });

  it("the 3D guide says what an empty query list sees", () => {
    const silent = GUIDES_3D.filter(
      ({ file, title }, at) => !part(file, title).includes(EMPTY_LIST[at] ?? ""),
    );
    expect(silent.map(({ file }) => file)).toEqual([]);
  });

  it("no page says linkGroups is 2D only", () => {
    const wrong = TWO_D_ONLY.filter(([file, said]) => read(file).includes(said));
    expect(wrong.map(([file]) => file)).toEqual([]);
    expect(jsdoc()).toContain("in 2D and 3D");
    expect(jsdoc()).not.toContain("does not export it");
  });

  it("the 3D pages name linkGroups", () => {
    expect(NAMING_PAGES_3D.filter((file) => !read(file).includes("linkGroups"))).toEqual([]);
  });

  it("no page says a 3D world holds one table", () => {
    const wrong = WORLD_RULES.filter(([file, rule]) => {
      const page = read(file);
      return !page.includes(rule) || ONE_TABLE.test(page);
    });
    expect(wrong.map(([file]) => file)).toEqual([]);
  });
});
