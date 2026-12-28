/**
 * Two renderers draw the same look the same way: each rule of `#gwen/visual` is written on the EN
 * page, on the FR page and in the doc comments of `visual.ts`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

function read(relative: string): string {
  return readFileSync(`${REPO_ROOT}${relative}`, "utf8");
}

const flat = (text: string): string => text.replace(/\s+/g, " ");

/** The text of one `## ` section of a page, on one line. */
function section(page: string, title: string): string {
  const start = page.indexOf(`## ${title}\n`);
  if (start === -1) return "";
  const end = page.indexOf("\n## ", start + 1);
  return flat(page.slice(start, end === -1 ? page.length : end));
}

/** The doc comments of a source, without their stars, on one line. */
function docComments(source: string): string {
  return flat(
    [...source.matchAll(/\/\*\*([\s\S]*?)\*\//g)]
      .map((match) => (match[1] ?? "").replace(/^\s*\* ?/gm, ""))
      .join(" "),
  );
}

const enPage = read("docs/api/visual.md");
const frPage = read("docs/fr/api/visual.md");
const comments = docComments(read("packages/schema/src/visual.ts"));
const enRules = section(enPage, "Rules");
const frRules = section(frPage, "Règles");

interface Rule {
  readonly en: string;
  readonly fr: string;
  /** The words of the doc comment, when they are not those of the EN page. */
  readonly source?: string;
  /** The page has a section of its own for this rule, so it is read on the whole page. */
  readonly anywhere?: true;
}

/** Every place where a rule is not written. */
function missing(rules: readonly Rule[]): string[] {
  return rules.flatMap((rule) =>
    [
      { place: "EN page", text: rule.anywhere ? flat(enPage) : enRules, words: rule.en },
      { place: "FR page", text: rule.anywhere ? flat(frPage) : frRules, words: rule.fr },
      { place: "visual.ts", text: comments, words: rule.source ?? rule.en },
    ]
      .filter(({ text, words }) => !text.includes(words))
      .map(({ place, words }) => `${place}: ${words}`),
  );
}

describe("docs #gwen/visual rules", () => {
  it("visual pose rules", () => {
    expect(
      missing([
        {
          en: "A look follows the drawn pose of the actor (place, rotation, scale). No call per frame.",
          fr: "Un look suit la pose dessinée de l'acteur (place, rotation, échelle). Aucun appel par image.",
        },
        {
          en: "An actor with no 2D transform is drawn at (0, 0) of the world, rotation 0, scale 1.",
          fr: "Un acteur sans transform 2D est dessiné en (0, 0) du monde, rotation 0, échelle 1.",
        },
        {
          en: "`anchor` goes from 0 to 1. The default is the centre.",
          fr: "`anchor` va de 0 à 1. Le défaut est le centre.",
        },
        {
          en: "Without a camera, (0, 0) is the centre of the screen at zoom 1",
          fr: "Sans caméra, (0, 0) est le centre de l'écran au zoom 1",
        },
      ]),
    ).toEqual([]);
  });

  it("visual hidden rules", () => {
    expect(
      missing([
        {
          en: "Nothing is drawn while the actor sleeps or waits in a pool.",
          fr: "Rien n'est dessiné tant que l'acteur dort ou attend dans un pool.",
        },
        {
          en: "An actor given back to its pool while a modal scene covers its own scene is not drawn.",
          fr: "Un acteur rendu à son pool pendant qu'une scène modale couvre sa propre scène n'est pas dessiné.",
        },
      ]),
    ).toEqual([]);
  });

  it("visual order rules", () => {
    expect(
      missing([
        {
          en: "`order` is any finite number: 0.5 goes between 0 and 1.",
          fr: "`order` est un nombre fini quelconque : 0.5 passe entre 0 et 1.",
        },
        {
          en: "The default `order` is 0. A higher `order` is in front.",
          fr: "Le `order` par défaut est 0. Un `order` plus grand passe devant.",
        },
        {
          en: "For equal orders, the look created last is in front, and `set({ order })` with the same value does not change that.",
          fr: "À ordre égal, le look créé en dernier passe devant, et `set({ order })` avec la même valeur n'y change rien.",
        },
      ]),
    ).toEqual([]);
  });

  it("visual default rules", () => {
    expect(
      missing([
        {
          en: "`opacity` goes from 0 to 1. The default is 1.",
          fr: "`opacity` va de 0 à 1. Le défaut est 1.",
        },
        { en: "`visible` is true by default.", fr: "`visible` vaut true par défaut." },
        {
          en: "`round` draws an ellipse in the box.",
          fr: "`round` dessine une ellipse dans la boîte.",
        },
        {
          en: "A colour is `#rgb` or `#rrggbb`. Another one is a type error at `useBox`, `useImage` and `set`.",
          fr: "Une couleur est `#rgb` ou `#rrggbb`. Une autre est une erreur de type à `useBox`, `useImage` et `set`.",
          source: "`#rgb` or `#rrggbb`, checked at `useBox`, `useImage` and `set`.",
          anywhere: true,
        },
      ]),
    ).toEqual([]);
  });

  it("size from the frame", () => {
    expect(
      missing([
        {
          en: "A picture with no `w`, `h` and `repeat` has the size of its `frame`, or of the whole file: one unit for one pixel.",
          fr: "Une image sans `w`, `h` ni `repeat` a la taille de sa `frame`, ou du fichier entier : une unité pour un pixel.",
        },
      ]),
    ).toEqual([]);
  });

  it("one side keeps the ratio", () => {
    expect(
      missing([
        {
          en: "With one side given and no `repeat`, the other side keeps the ratio of the `frame`, or of the whole file: `frame: [0, 0, 16, 32]` with `w: 32` gives 32 by 64.",
          fr: "Avec un seul côté donné et sans `repeat`, l'autre côté garde le rapport de la `frame`, ou du fichier entier : `frame: [0, 0, 16, 32]` avec `w: 32` donne 32 sur 64.",
        },
      ]),
    ).toEqual([]);
  });

  it("one side of a repeated picture", () => {
    expect(
      missing([
        {
          en: "With one side given and `repeat`, the other side is that side of one copy: `w: 640, repeat: [32, 16]` gives 640 by 16.",
          fr: "Avec un seul côté donné et `repeat`, l'autre côté est celui d'une copie : `w: 640, repeat: [32, 16]` donne 640 sur 16.",
        },
      ]),
    ).toEqual([]);
  });

  it("size of one copy", () => {
    expect(
      missing([
        {
          en: "With `repeat` and no side given, the size is that of one copy.",
          fr: "Avec `repeat` et aucun côté donné, la taille est celle d'une copie.",
        },
      ]),
    ).toEqual([]);
  });

  it("set computes a missing side again", () => {
    expect(
      missing([
        {
          en: "`set` of the other side or of `frame` computes again a side that was never given: `set({ w })` computes `h` again when `h` was never given.",
          fr: "`set` de l'autre côté ou de `frame` recalcule un côté jamais donné : `set({ w })` recalcule `h` quand `h` n'a jamais été donné.",
        },
      ]),
    ).toEqual([]);
  });
});
