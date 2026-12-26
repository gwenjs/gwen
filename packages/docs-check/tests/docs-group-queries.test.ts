/**
 * The composables and API pages, English and French, show that a query takes a collision group.
 * The API pages and the TSDoc of the queries offer nothing else.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (page: string): string => readFileSync(path.join(repoRoot, page), "utf8");

/** The text of the section `title`, up to the next one. */
const section = (page: string, title: string): string =>
  read(page).split(`\n## ${title}\n`)[1]?.split("\n## ")[0] ?? "";

/** Whether a code block of the section has `groups` with a group, alone or first of a list. */
const showsQuery = (text: string): boolean =>
  text.split("```").some((block, i) => i % 2 === 1 && /groups: \[?Groups\./.test(block));

/** Whether each line of `page` that starts with `start` names `PhysicsGroup`. */
const rowsNaming = (page: string, start: string): boolean[] =>
  read(page)
    .split("\n")
    .filter((line) => line.startsWith(start))
    .map((line) => line.includes("`PhysicsGroup`"));

/** Whether one line of `page` names `groups` and each of `queries`. */
const lists = (page: string, queries: readonly string[]): boolean =>
  read(page)
    .split("\n")
    .some((line) => ["groups", ...queries].every((name) => line.includes(`\`${name}\``)));

/** A `groups` value made of `Groups.*`: one group, or a list of them. */
const OF_GROUPS = /^(Groups\.\w+|\[\s*Groups\.\w+(\s*,\s*Groups\.\w+)*\s*\])$/;

/** The values given to `groups` in the code blocks of `text`. */
const given = (text: string): string[] =>
  text
    .split("```")
    .filter((_, i) => i % 2 === 1)
    .flatMap((code) => [...code.matchAll(/\bgroups:\s*(\[[^\]]*\]|[^,}\n]+)/g)])
    .map((match) => (match[1] ?? "").trim());

/** The lines that name `groups` and offer it something else than a group, code spans apart. */
const offering = (text: string): string[] =>
  text
    .split("\n")
    .filter((line) => line.includes("`groups`"))
    .filter(
      (line) =>
        line.includes("`0`") ||
        /\b(mask|number|name|layers?|masque|nombre|nom|calques?|couches?)\b/i.test(
          line.replace(/`[^`]*`/g, ""),
        ),
    );

/** An unknown name of a query, or its code. */
const UNKNOWN =
  /UNKNOWN_LAYER|physics[23]d-unknown-layer|unknown (layer )?name|\bnom (de (calque|couche) )?inconnu/gi;

/** The sources that document a query. */
const QUERY_SOURCES = [
  "physics-core/src/types.ts",
  "physics2d/src/types/api.ts",
  "physics2d/src/types/queries.ts",
  "physics2d/src/composables/cast-ray.ts",
  "physics2d/src/composables/cast-shape.ts",
  "physics2d/src/composables/use-raycast.ts",
  "physics2d/src/composables/use-shape-cast.ts",
  "physics2d/src/composables/use-overlap.ts",
  "physics3d/src/types/api.ts",
  "physics3d/src/types/joints.ts",
  "physics3d/src/composables/use-raycast.ts",
  "physics3d/src/composables/use-shape-cast.ts",
  "physics3d/src/composables/use-overlap.ts",
];

/** Each doc comment of `source` with the line it documents, in one line, if it names `groups`. */
const queryDocs = (source: string): string[] =>
  [...source.matchAll(/\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*[^\n]*/g)]
    .map(([doc]) => doc.replace(/\n\s*(\*(?!\/))?\s*/g, " "))
    .filter((doc) => /\bgroups\b/.test(doc));

/** A mask, a number or a layer name offered to `groups`, or the code of an unknown name. */
const NOT_A_GROUP = /UNKNOWN_LAYER|\ba mask\b|layer name|`groups` name|groups: \[?["'\d]/;

const LANGUAGES = [
  { root: "docs", title: "Collision groups" },
  { root: "docs/fr", title: "Groupes de collision" },
];

describe("the pages on the groups of a query", () => {
  it("pages show a query with a group", () => {
    const found = LANGUAGES.map(({ root, title }) => {
      const api2d = `${root}/api/physics2d.md`;
      const api3d = `${root}/api/physics3d.md`;
      return {
        root,
        composables: ["2d", "3d"].map((dim) =>
          showsQuery(section(`${root}/physics/physics${dim}-composables.md`, title)),
        ),
        rows2d: rowsNaming(api2d, "| `groups` |"),
        rows3d: rowsNaming(api3d, "- `groups`"),
        new2d: lists(api2d, ["queryRadius", "queryRect", "pointQuery"]),
        new3d: lists(api3d, ["projectPoint"]),
      };
    });

    expect(found).toEqual(
      LANGUAGES.map(({ root }) => ({
        root,
        composables: [true, true],
        rows2d: [true, true],
        rows3d: [true],
        new2d: true,
        new3d: true,
      })),
    );
  });

  it("the API pages give a query groups only", () => {
    const pages = LANGUAGES.flatMap(({ root }) =>
      ["2d", "3d"].map((dim) => {
        const page = `${root}/api/physics${dim}.md`;
        const text = read(page);
        const values = given(text);
        return {
          page,
          examples: values.length > 0,
          values: values.filter((value) => !OF_GROUPS.test(value)),
          offering: offering(text),
          unknown: text.match(UNKNOWN) ?? [],
        };
      }),
    );

    expect(pages).toEqual(
      pages.map(({ page }) => ({ page, examples: true, values: [], offering: [], unknown: [] })),
    );
    const registryPages = [
      ...LANGUAGES.map(({ root }) => `${root}/api/physics-core.md`),
      "packages/physics-core/README.md",
    ];
    expect(registryPages.filter((page) => /[Rr]egistry\.resolve\b/.test(read(page)))).toEqual([]);
  });

  it("no query TSDoc names a layer", () => {
    const sources = QUERY_SOURCES.map((file) => {
      const docs = queryDocs(read(`packages/${file}`));
      return {
        file,
        documented: docs.length > 0,
        stale: docs.filter((doc) => NOT_A_GROUP.test(doc)),
      };
    });

    expect(sources).toEqual(QUERY_SOURCES.map((file) => ({ file, documented: true, stale: [] })));
  });
});
