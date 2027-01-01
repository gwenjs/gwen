/**
 * The page on `definers` for the author of a kit (#2068), EN and FR: in both sidebars, its blocks
 * compile, and it states each field rule, the errors and the limits. Its example runs in
 * `packages/vite/tests/definer-page.test.ts`.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NORMAL_FORM =
  "defineScene<GwenSceneName, SceneOptions>(name, buildLevel(level), { ...level })";
/** The keys of `SceneOptions` that core reads. */
const SCENE_OPTIONS = ["keepAlive", "overlay", "clock", "preload", "canEnter"];

function text(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

function fencesOf(rel: string): Fence[] {
  return extractFences(text(rel), rel).filter((fence) => fence.language === "ts");
}

/** The keys of `interface Level extends SceneOptions` that are not scene options. */
function ownKeys(code: string): string[] {
  const file = ts.createSourceFile("level.ts", code, ts.ScriptTarget.Latest, true);
  return file.statements.flatMap((statement) => {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== "Level") return [];
    const parents = statement.heritageClauses?.flatMap((clause) => [...clause.types]) ?? [];
    if (!parents.some((parent) => parent.getText(file) === "SceneOptions")) return [];
    const names = statement.members.map((member) => member.name?.getText(file) ?? "");
    return names.filter((name) => !SCENE_OPTIONS.includes(name));
  });
}

/** The words of `needed` that the page `rel` lacks. */
function missing(rel: string, needed: readonly string[]): string[] {
  const page = text(rel);
  return needed.filter((word) => !page.includes(word));
}

describe("define functions docs", () => {
  it("the page is listed and its blocks compile", () => {
    const config = text("docs/.vitepress/config.ts");
    const pages = ["", "fr/"].map((prefix) => {
      expect(config).toContain(`link: '/${prefix}kit/define-functions'`);
      return fencesOf(`docs/${prefix}kit/define-functions.md`);
    });
    const [en = [], fr = []] = pages;

    expect(en).not.toStrictEqual([]);
    for (const fences of pages) {
      expect(fences.filter((fence) => fence.tag !== "check")).toStrictEqual([]);
      expect(checkFences(fences)).toStrictEqual([]);
    }
    const normal = en.filter((fence) => fence.code.includes(NORMAL_FORM));
    expect(normal.flatMap((fence) => ownKeys(fence.code))).not.toStrictEqual([]);
    const blocks = (fences: readonly Fence[]) =>
      fences.map(({ sourcePath, code }) => ({ sourcePath, code }));
    expect(blocks(fr)).toStrictEqual(blocks(en));
  });

  it("the page states each field rule", () => {
    expect(
      missing("docs/kit/define-functions.md", [
        "`from` is compared letter for letter",
        "one definer for each path",
        "`takesName` writes the name of the variable as the first argument, for an actor, a system and a prefab only",
        `\`${NORMAL_FORM}\``,
        "GWEN reads the options of a scene later, so the copy lets the package use `level` as it likes",
        "A package that renames or computes an option does not set `optionsAt`",
        "// Bad:",
        "CORE:FEATURE_DISABLED",
        "found, named, typed and reloaded",
        "the name of its variable",
        "is hoisted",
        "the package declares `definePanel` with `optionsAt: 1`.\n\n**node_modules/@my-scope/kit/panel.ts**",
        "`CORE:FEATURE_DISABLED`. To repair it, write nothing on `level` before the copy, or give `level` itself to `defineScene`; a package that must add an option of its own does not set `optionsAt`.",
      ]),
    ).toStrictEqual([]);
    expect(
      missing("docs/fr/kit/define-functions.md", [
        "`from` est comparé lettre à lettre",
        "une définition pour chaque chemin",
        "`takesName` écrit le nom de la variable en premier argument, pour un acteur, un système et un préfab seulement",
        `\`${NORMAL_FORM}\``,
        "GWEN lit les options d’une scène plus tard, la copie laisse donc le paquet utiliser `level` comme il veut",
        "Un paquet qui renomme ou calcule une option ne met pas `optionsAt`",
        "// Bad:",
        "CORE:FEATURE_DISABLED",
        "trouvées, nommées, typées et rechargées",
        "le nom de sa variable",
        "est remontée",
        "le paquet déclare `definePanel` avec `optionsAt: 1`.\n\n**node_modules/@my-scope/kit/panel.ts**",
        "`CORE:FEATURE_DISABLED`. Pour réparer, n’écrivez rien sur `level` avant la copie, ou donnez `level` lui-même à `defineScene` ; un paquet qui doit ajouter une option à lui ne met pas `optionsAt`.",
      ]),
    ).toStrictEqual([]);
  });

  it("the page states errors and limits", () => {
    expect(
      missing("docs/kit/define-functions.md", [
        "APP:CONFIG_INVALID",
        "A kit installed in `node_modules` is not checked",
        "A linked kit is checked",
        "`defineEnemy({ setup })`, is not read for `useActor`",
        "a name that the build cannot read (an import, a parameter, a `let`) is not seen",
        "the name of the variable is written before it",
        "`useActor` on a binding that is not at module scope raises `VITE:TRANSFORM_UNSUPPORTED`",
        "The row loops of a definer query stay as written",
        "an async `self.onEnter` there is not wrapped",
      ]),
    ).toStrictEqual([]);
    expect(
      missing("docs/fr/kit/define-functions.md", [
        "APP:CONFIG_INVALID",
        "Un kit installé dans `node_modules` n’est pas vérifié",
        "Un kit lié est vérifié",
        "`defineEnemy({ setup })`, n’est pas lue pour `useActor`",
        "un nom que le build ne sait pas lire (un import, un paramètre, un `let`) n’est pas vu",
        "le nom de la variable s’écrit avant lui",
        "`useActor` sur une liaison hors de la portée du module lève `VITE:TRANSFORM_UNSUPPORTED`",
        "Les boucles de lignes d’une requête déclarée restent telles qu’écrites",
        "un `self.onEnter` async n’y est pas enveloppé",
      ]),
    ).toStrictEqual([]);
  });

  it("a promise check is in the error page", () => {
    const message = "``<rule>: `check` returned a promise, it must be synchronous.``";
    for (const [file, sentence] of [
      [
        "docs/api/errors.md",
        "A `check` of `constantCalls` that returns a promise gives this code too, with its own message:",
      ],
      [
        "docs/fr/api/errors.md",
        "Un `check` de `constantCalls` qui renvoie une promesse donne aussi ce code, avec son propre message :",
      ],
    ] as const) {
      const section = text(file)
        .split("\n### ")
        .find((part) => part.startsWith("VITE:TRANSFORM_UNIT_FAILED "));
      expect(section, file).toContain(`${sentence} ${message}`);
    }
  });
});
