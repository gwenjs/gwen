/**
 * The types of `definers` are public. Their JSDoc states the rule of each field, and their JSDoc
 * and API pages say that `gwen()` gives them to the build.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { checkFence } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MODULE = "packages/schema/src/module.ts";
const DEFINER = "packages/schema/src/definer.ts";

const PUBLIC_TYPES = `
import type { GwenDefiner, GwenModule, GwenModuleDefinition } from "@gwenjs/schema"
import type { GwenDefiner as KitDefiner } from "@gwenjs/kit/module"

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Kinds = "scene" | "actor" | "system" | "prefab" | "query" | "component" | "layout" | "zone"
type Scene = Extract<GwenDefiner, { makes: "scene" }>

export const call: Equal<GwenDefiner["call"], string> = true
export const from: Equal<GwenDefiner["from"], string> = true
export const makes: Equal<GwenDefiner["makes"], Kinds> = true
export const takesName: Equal<GwenDefiner["takesName"], true | undefined> = true
export const optionsAt: Equal<Scene["optionsAt"], number | undefined> = true
export const kit: Equal<KitDefiner, GwenDefiner> = true
export const field: Equal<GwenModuleDefinition["definers"], readonly GwenDefiner[] | undefined> = true
export const moduleField: Equal<GwenModule["definers"], readonly GwenDefiner[] | undefined> = true
`;

const WRONG_FIELDS = `
import type { GwenDefiner } from "@gwenjs/schema"

type Base = { readonly call: "defineLevel"; readonly from: "my-kit" }
type Assigns<A> = A extends GwenDefiner ? true : false

export const minimal: Assigns<Base & { readonly makes: "actor" }> = true
export const scene: Assigns<Base & { readonly makes: "scene"; readonly optionsAt: 1 }> = true
export const actor: Assigns<Base & { readonly makes: "actor"; readonly optionsAt: 1 }> = false
export const unnamed: Assigns<Base & { readonly makes: "actor"; readonly takesName: false }> = false
`;

function compiles(code: string) {
  return checkFence({ file: "definers", line: 0, language: "ts", code, tag: "check" });
}

function text(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

/** The section of `page` whose heading holds `anchor`, up to the next one, or "". */
function section(page: string, anchor: string): string {
  const at = page.indexOf(anchor);
  if (at === -1) return "";
  const end = page.indexOf("\n## ", at);
  return page.slice(at, end === -1 ? undefined : end);
}

/**
 * The JSDoc of each member `name` of the declaration `owner`, on one line, or "" when there is
 * none.
 */
function memberDoc(source: string, owner: string, name: string): string {
  const at = path.join(root, source);
  if (!existsSync(at)) return "";
  const file = ts.createSourceFile(source, readFileSync(at, "utf8"), ts.ScriptTarget.Latest, true);
  const docs: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertySignature(node) && node.name.getText(file) === name) {
      docs.push(...ts.getJSDocCommentsAndTags(node).map((doc) => doc.getText(file)));
    }
    ts.forEachChild(node, visit);
  };
  for (const statement of file.statements) {
    const declaration =
      ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement);
    if (declaration && statement.name.text === owner) visit(statement);
  }
  return docs
    .join(" ")
    .replace(/\n\s*\*/g, "")
    .replace(/\s+/g, " ");
}

describe("definers", () => {
  it("definer types are public", () => {
    expect(compiles(PUBLIC_TYPES)).toBeNull();
  });

  it("definer types refuse a wrong field", () => {
    expect(compiles(WRONG_FIELDS)).toBeNull();
  });

  it("pages say gwen reads definers", () => {
    const english = "`gwen()` gives `definers` to the build";
    const jsdoc = memberDoc(MODULE, "GwenModuleDefinition", "definers");
    expect(jsdoc).toContain(english);
    expect(jsdoc).not.toContain("the next part");
    for (const [dir, sentence] of [
      ["docs/api", english],
      ["docs/fr/api", "`gwen()` donne `definers` au build"],
    ] as const) {
      expect(section(text(`${dir}/schema.md`), "{#definers}"), dir).toContain(sentence);
    }
  });

  it("API pages document definers", () => {
    const words = ["GwenDefiner", "`call`", "`from`", "`makes`", "`takesName`", "`optionsAt`"];
    const fence = "definers?: readonly import('@gwenjs/schema').GwenDefiner[]";
    for (const dir of ["docs/api", "docs/fr/api"]) {
      const definers = section(text(`${dir}/schema.md`), "{#definers}");
      for (const word of ['"zone"', ...words]) expect(definers, dir).toContain(word);
      expect(text(`${dir}/kit.md`), dir).toContain(fence);
    }
  });

  it("pages say what from refuses", () => {
    for (const [dir, sentence] of [
      [
        "docs/api",
        "`from` never names GWEN: a `@gwenjs/` dependency of `@gwenjs/app`, with any subpath, `#gwen` and `#gwen/<x>` are refused.",
      ],
      [
        "docs/fr/api",
        "`from` ne nomme jamais GWEN : une dépendance `@gwenjs/` de `@gwenjs/app`, avec tout sous-chemin, `#gwen` et `#gwen/<x>` sont refusés.",
      ],
    ] as const) {
      expect(section(text(`${dir}/schema.md`), "{#definers}"), dir).toContain(sentence);
    }
  });

  it("takesName names three kinds", () => {
    const english = [
      "The build writes it for an actor, a system and a prefab only.",
      "The game names the other kinds.",
    ];
    const french = [
      "Le build l'écrit pour un acteur, un système et un prefab seulement.",
      "Le jeu nomme les autres sortes.",
    ];
    const pages = [
      {
        file: DEFINER,
        doc: memberDoc(DEFINER, "GwenDefiner", "takesName"),
        said: english,
        old: "for every kind",
      },
      ...(
        [
          ["docs/api", english, "for every kind"],
          ["docs/fr/api", french, "pour chaque sorte"],
        ] as const
      ).map(([dir, said, old]) => ({
        file: `${dir}/schema.md`,
        doc: section(text(`${dir}/schema.md`), "{#definers}"),
        said,
        old,
      })),
    ];
    for (const { file, doc, said, old } of pages) {
      for (const sentence of said) expect(doc, file).toContain(sentence);
      expect(doc, file).not.toContain(old);
    }
  });

  it("JSDoc states each field rule", () => {
    const rules = {
      call: ["The name exported"],
      from: ["letter for letter", "from two paths declares both"],
      makes: ["function of GWEN"],
      takesName: ["FIRST argument", "nothing is added to the call"],
      optionsAt: [
        "given to `defineScene` as it is",
        "renames or computes an option does not set it",
      ],
    };
    for (const [field, sentences] of Object.entries(rules)) {
      const doc = memberDoc(DEFINER, "GwenDefiner", field);
      for (const sentence of sentences) expect(doc, field).toContain(sentence);
    }
  });
});
