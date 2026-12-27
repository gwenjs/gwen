/**
 * The layer codes of both dimensions are gone, the fix of a dropped events warning names groups,
 * and the cause of the invalid groups code names a query, English and French.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

const DIMENSIONS = ["2d", "3d"];
const CODES = ["INVALID_LAYERS", "UNKNOWN_LAYER"];

/** One entry of an `errors.table.json`, as far as this file reads it. */
interface TableCode {
  readonly name: string;
  readonly en: { readonly cause: string; readonly fix: string };
  readonly fr: { readonly cause: string; readonly fix: string };
}

/** The entry of `name` in the table of one package. */
function tableCode(pkg: string, name: string): TableCode | undefined {
  const table: { readonly codes: readonly TableCode[] } = JSON.parse(
    read(`packages/${pkg}/errors.table.json`),
  );
  return table.codes.find((entry) => entry.name === name);
}

/** The text after `Fix.` in the section of `code` of one errors page. */
const pageFix = (page: string, code: string): string =>
  read(page)
    .split(`\n### ${code} `)[1]
    ?.split("\nCause. ")[1]
    ?.split("\n")[0]
    ?.split(" Fix. ")[1] ?? "";

const LANGUAGES = [
  { root: "docs", groups: /\bgroups\b/i },
  { root: "docs/fr", groups: /\bgroupes\b/i },
];

/** A fix that still sends a reader to layers or masks. */
const LAYER_WORDS = /\b(layers?|masks?|calques?|masques?)\b/i;

describe("the layer codes are gone", () => {
  it("no error table or errors page holds a layer code", () => {
    const sources = DIMENSIONS.flatMap((dim) =>
      ["errors.table.json", "src/errors.generated.ts"].map((file) => {
        const source = `packages/physics${dim}/${file}`;
        const text = read(source);
        return { source, held: CODES.filter((code) => text.includes(code)) };
      }),
    );
    const pages = LANGUAGES.map(({ root }) => {
      const source = `${root}/api/errors.md`;
      const text = read(source);
      const codes = DIMENSIONS.flatMap((dim) => CODES.map((code) => `PHYSICS${dim[0]}D:${code}`));
      return { source, held: codes.filter((code) => text.includes(code)) };
    });
    const found = [...sources, ...pages];

    expect(found).toEqual(found.map(({ source }) => ({ source, held: [] })));
  });

  it("the dropped events fix names groups", () => {
    const fixes = DIMENSIONS.flatMap((dim) => {
      const dropped = tableCode(`physics${dim}`, "COLLISION_EVENTS_DROPPED");
      const [english = "", french = ""] = [dropped?.en.fix, dropped?.fr.fix];
      return LANGUAGES.flatMap(({ root, groups }) => {
        const code = `PHYSICS${dim[0]}D:COLLISION_EVENTS_DROPPED`;
        const texts = [
          {
            where: `${root} table ${code}`,
            fix: root === "docs" ? english : french,
          },
          { where: `${root} page ${code}`, fix: pageFix(`${root}/api/errors.md`, code) },
        ];
        return texts.map(({ where, fix }) => ({
          where,
          groups: groups.test(fix),
          layers: LAYER_WORDS.test(fix),
        }));
      });
    });

    expect(fixes).toEqual(fixes.map(({ where }) => ({ where, groups: true, layers: false })));
  });

  it("the invalid groups cause names a query", () => {
    const entry = tableCode("physics-core", "INVALID_COLLISION_GROUPS");
    const causes = LANGUAGES.flatMap(({ root }) => {
      const page = read(`${root}/api/errors.md`);
      const section = page.split("\n### PHYSICS:INVALID_COLLISION_GROUPS ")[1];
      return [
        { where: `${root} table`, cause: root === "docs" ? entry?.en.cause : entry?.fr.cause },
        { where: `${root} page`, cause: section?.split("\nCause. ")[1]?.split(" Fix. ")[0] },
      ];
    });
    const found = causes.map(({ where, cause = "" }) => ({
      where,
      groups: cause.includes("`groups`"),
      query: /\b(query|requête)/i.test(cause),
    }));

    expect(found).toEqual(found.map(({ where }) => ({ where, groups: true, query: true })));
  });
});
