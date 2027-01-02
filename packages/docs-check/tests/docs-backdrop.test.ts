/**
 * The page of `#gwen/backdrop`, EN and FR: what it needs, the rules every renderer follows, and one
 * example that puts the drawing of a level where its collisions are.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const EN = "docs/api/backdrop.md";
const FR = "docs/fr/api/backdrop.md";

/** A file that may not be there yet: then all that it should say is missing. */
function read(file: string): string {
  return existsSync(`${REPO_ROOT}${file}`) ? readFileSync(`${REPO_ROOT}${file}`, "utf8") : "";
}

const flat = (text: string): string => text.replace(/\s+/g, " ");

/** `file: words` for each file that does not hold its words. */
function absent(rows: readonly (readonly [file: string, words: string])[]): string[] {
  return rows
    .filter(([file, words]) => !flat(read(file)).includes(words))
    .map(([file, words]) => `${file}: ${words}`);
}

/** Every place where one of the `[en, fr]` pairs is not written. */
function unwritten(pairs: readonly (readonly [en: string, fr: string])[]): string[] {
  return absent(
    pairs.flatMap(([en, fr]) => [
      [EN, en],
      [FR, fr],
    ]),
  );
}

/** The first paragraph under the title of a page. */
function opening(file: string): string {
  return flat(read(file).split("# `#gwen/backdrop`\n\n")[1]?.split("\n\n")[0] ?? "");
}

/** The words of the comment that stands over `marker` in the types of the entry. */
function commentOver(marker: string): string {
  const source = read("packages/schema/src/backdrop.ts");
  const comment = source.split(marker)[0]?.split("/**").at(-1) ?? "";
  return flat(comment.replace(/^\s*\* ?/gm, ""));
}

const EARLY_SET: readonly [en: string, fr: string] = [
  "Nothing is drawn until its picture is loaded. A `set` made before that is kept: the last value given wins at the first drawing.",
  "Rien n'est dessiné tant que son image n'est pas chargée. Un `set` fait avant est gardé : la dernière valeur donnée gagne au premier dessin.",
];

describe("docs #gwen/backdrop", () => {
  it("the backdrop page is listed and opens with its need", () => {
    const config = read("docs/.vitepress/config.ts");
    for (const base of ["/api", "/fr/api"]) {
      expect(flat(config)).toContain(
        `{ text: '#gwen/visual', link: '${base}/visual' }, { text: '#gwen/backdrop', link: '${base}/backdrop' },`,
      );
    }
    expect(opening(EN)).toBe(
      "The entry works once a renderer of your project implements it. No renderer does yet. Its types are in `@gwenjs/schema`.",
    );
    expect(opening(FR)).toBe(
      "L'entrée fonctionne dès qu'un renderer de votre projet l'implémente. Aucun renderer ne le fait encore. Ses types sont dans `@gwenjs/schema`.",
    );
  });

  it("the rule of an early set is written", () => {
    expect(unwritten([EARLY_SET])).toEqual([]);
    expect(commentOver("export interface BackdropHandle")).toContain(EARLY_SET[0]);
  });

  it("the rule of two viewports is written", () => {
    expect(
      unwritten([
        [
          "A backdrop shows in the same viewports as a look of `#gwen/visual`, each with its own camera, and is cut at the sides of each one.",
          "Un décor se montre dans les mêmes viewports qu'un look de `#gwen/visual`, chacun avec sa caméra, et il est coupé aux bords de chacun.",
        ],
      ]),
    ).toEqual([]);
  });

  it("the pages give the rules and the wrong maps", () => {
    expect(
      unwritten([
        [
          "`useTiles` and `useScenery` are called in a scene, a system or an actor.",
          "`useTiles` et `useScenery` s'appellent dans une scène, un système ou un acteur.",
        ],
        [
          "A backdrop stands in the world: it does not follow the actor that made it.",
          "Un décor est posé dans le monde : il ne suit pas l'acteur qui l'a créé.",
        ],
        [
          "It leaves with its owner, and is hidden while its owner sleeps or waits in a pool.",
          "Il part avec son propriétaire, et est caché tant que son propriétaire dort ou attend dans un pool.",
        ],
        ["`grid` is read at the call", "`grid` est lue à l'appel"],
        [
          "`front` is fixed for the life of the backdrop.",
          "`front` est fixé pour la vie du décor.",
        ],
        [
          "`parallax` is how fast it moves on the screen when the camera moves, on each axis: 1 as the world, 0.5 half as fast, 0 not at all.",
          "`parallax` est sa vitesse à l'écran quand la caméra bouge, sur chaque axe : 1 comme le monde, 0.5 deux fois moins vite, 0 pas du tout.",
        ],
        [
          "At any zoom, it is drawn as by a camera at `camera * parallax`.",
          "À tout zoom, il est dessiné comme par une caméra placée en `camera * parallax`.",
        ],
        [
          "At 0 a layer does not move, but the zoom still makes it bigger around the centre.",
          "À 0, une couche ne bouge pas, mais le zoom l'agrandit quand même autour du centre.",
        ],
        [
          "`order` is any finite number, 0 by default, among the backdrops of the same side: a higher `order` is in front.",
          "`order` est un nombre fini quelconque, 0 par défaut, entre les décors du même côté : un `order` plus grand passe devant.",
        ],
        [
          "| A side of the map or `tileSizePx` is not a whole number above 0 | throws at the call | nothing is drawn |",
          "| Un côté de la carte ou `tileSizePx` n'est pas un nombre entier supérieur à 0 | lève à l'appel | rien n'est dessiné |",
        ],
        [
          "| `tiles.length` is not width x height | throws at the call | a missing tile is empty, the others are ignored |",
          "| `tiles.length` n'est pas largeur x hauteur | lève à l'appel | une tuile qui manque est vide, les autres sont ignorées |",
        ],
        [
          "| A tile number is negative or not whole | throws at the call | this tile is empty |",
          "| Un numéro de tuile est négatif ou pas entier | lève à l'appel | cette tuile est vide |",
        ],
        [
          "| A tile number is above the number of tiles of the picture | one error on `engine.errors` when the picture is loaded | this tile is empty |",
          "| Un numéro de tuile dépasse le nombre de tuiles de l'image | une erreur sur `engine.errors` quand l'image est chargée | cette tuile est vide |",
        ],
        [
          "| A side of the picture is not a multiple of `tileSizePx` | one error on `engine.errors` when the picture is loaded | the part of a tile at the right and at the bottom is ignored |",
          "| Un côté de l'image n'est pas un multiple de `tileSizePx` | une erreur sur `engine.errors` quand l'image est chargée | le bout de tuile à droite et en bas est ignoré |",
        ],
        ["`tile & 0x0fffffff`", "`tile & 0x0fffffff`"],
      ]),
    ).toEqual([]);
    expect(commentOver("readonly parallax?:")).toContain(
      "How fast it moves on the screen when the camera moves, on each axis: 1 as the world, 0.5 half as fast, 0 not at all.",
    );
    // The shared check of renderer-core gives it to every renderer.
    expect(unwritten([["`RENDERER:TILES_INVALID`", "`RENDERER:TILES_INVALID`"]])).toEqual([]);
  });

  it("the wrong map table has the card limit", () => {
    expect(
      unwritten([
        [
          "| A map has too many tiles for the graphics card (three.js) | one error on `engine.errors`, nothing is drawn | one error on `engine.errors`, nothing is drawn |",
          "| Une carte a trop de tuiles pour la carte graphique (three.js) | une erreur sur `engine.errors`, rien n'est dessiné | une erreur sur `engine.errors`, rien n'est dessiné |",
        ],
      ]),
    ).toEqual([]);
  });

  it("the wrong map code has its pages", () => {
    expect(
      absent([
        ["packages/renderer-core/errors.table.json", '"name": "TILES_INVALID"'],
        [
          "packages/renderer-core/src/errors.generated.ts",
          'TILES_INVALID: "RENDERER:TILES_INVALID",',
        ],
      ]),
    ).toEqual([]);
    const heading = "### RENDERER:TILES_INVALID {#renderer-tiles-invalid}";
    for (const page of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      const entry = read(page).split(`${heading}\n\n`)[1]?.split("\n### ")[0] ?? "";
      expect(entry, page).toContain("Cause. ");
      expect(entry, page).toContain("Fix. ");
    }
  });

  it("the wrong map code says who tells it in production", () => {
    const heading = "### RENDERER:TILES_INVALID {#renderer-tiles-invalid}";
    const entry = (page: string): string =>
      flat(read(page).split(`${heading}\n\n`)[1]?.split("\n### ")[0] ?? "").trim();

    expect(entry("docs/api/errors.md")).toBe(
      "Cause. `getTileGridFault` found a fault in a map of tiles, or in the size of its picture: in development only. Or a map has too many tiles for the graphics card: a renderer with this limit (three.js) tells it, in production too, and nothing of this map is drawn. Fix. Correct the map or the picture: the message names the first fault and its place, the hint gives the fix. Cut a map too big into several maps.",
    );
    expect(entry("docs/fr/api/errors.md")).toBe(
      "Cause. `getTileGridFault` a trouvé une faute dans une carte de tuiles, ou dans la taille de son image : en développement seulement. Ou une carte a trop de tuiles pour la carte graphique : un renderer qui a cette limite (three.js) le dit, en production aussi, et rien de cette carte n'est dessiné. Fix. Corrigez la carte ou l'image : le message nomme la première faute et sa place, le hint donne la correction. Découpez une carte trop grande en plusieurs cartes.",
    );
  });

  it("pages name the backdrop rules", () => {
    const wrongMap: readonly (readonly [file: string, title: string])[] = [
      [EN, "## A wrong map"],
      [FR, "## Une carte fausse"],
    ];
    for (const [file, title] of wrongMap) {
      expect(read(file).split(title)[1] ?? "", file).toContain("`RENDERER:TILES_INVALID`");
    }

    const rules = [
      "#gwen/backdrop",
      "writeBackdropOrigin",
      "getBackdropEdge",
      "writeBackdropCells",
      "getTileGridFault",
      "getBackdropTile",
    ];
    for (const file of ["docs/api/renderer-core.md", "docs/fr/api/renderer-core.md"]) {
      // The section that follows the one of `writeViewportRect`.
      const after = read(file).split("### `writeViewportRect()`")[1] ?? "";
      const section = after.split(/^### /m)[1] ?? "";
      expect(
        rules.filter((name) => !section.includes(name)),
        file,
      ).toEqual([]);
      expect(section, file).not.toContain("```ts");
    }

    expect(
      absent([
        ["docs/kit/custom-module.md", "(`visual`, `hud`, `backdrop`)"],
        ["docs/fr/kit/custom-module.md", "(`visual`, `hud`, `backdrop`)"],
        ["docs/kit/leaving-core.md", "`#gwen/visual`, `#gwen/hud` and `#gwen/backdrop`"],
        ["docs/fr/kit/leaving-core.md", "`#gwen/visual`, `#gwen/hud` et `#gwen/backdrop`"],
      ]),
    ).toEqual([]);
  });

  it("pages show the painter", () => {
    const pages = [
      [
        "docs/api/renderer-core.md",
        "### Rules of a backdrop",
        "### A renderer that uses the painter",
      ],
      [
        "docs/fr/api/renderer-core.md",
        "### Règles d'un décor",
        "### Un renderer qui utilise le peintre",
      ],
    ] as const;
    const names = ["createBackdropPainter", "chunksOf", "sort", "draw", "beginPicture", "free"];
    for (const [file, rules, example] of pages) {
      const page = read(file);
      const section = flat(page.split(rules)[1]?.split(/^### /m)[0] ?? "");
      expect(
        names.filter((name) => !section.includes(`${name}(`)),
        file,
      ).toEqual([]);
      const fence = extractFences(page.split(example)[1] ?? "", file)[0];
      expect(fence?.tag, file).toBe("check");
      expect(fence?.code, file).toContain("createBackdropPainter()");
    }
  });

  it("pages say how the painter turns and when to end it", () => {
    const pages = [
      [
        "docs/api/renderer-core.md",
        "### Rules of a backdrop",
        "does not turn",
        [
          "A turned view is drawn straight on a canvas of its own, then turned in one piece.",
          "That canvas is 4096 pixels on a side at most: a larger view is drawn smaller, then made larger.",
          "`painter.copiesOf(picture, repeat)` gives the cells of a picture of the scenery.",
          "Call `painter.end()` when the renderer stops: it gives back the chunks of every map and the canvas of a camera that turns.",
          "The cells of `copiesOf` still need `free()`.",
          "`fail` can be called at each picture while the browser refuses: tell the failure once.",
          "Call `chunksOf` and `copiesOf` once the picture is loaded.",
        ],
      ],
      [
        "docs/fr/api/renderer-core.md",
        "### Règles d'un décor",
        "ne tourne pas",
        [
          "Une vue tournée est dessinée droite sur un canvas à part, puis tournée d'une pièce.",
          "Ce canvas fait 4096 pixels de côté au plus : une vue plus grande est dessinée plus petite, puis agrandie.",
          "`painter.copiesOf(picture, repeat)` donne les cases d'une image du décor.",
          "Appelez `painter.end()` quand le renderer s'arrête : il rend les morceaux de toutes les cartes et le canvas d'une caméra qui tourne.",
          "Les cases de `copiesOf` demandent encore `free()`.",
          "`fail` peut être appelé à chaque image tant que le navigateur refuse : signalez l'échec une fois.",
          "Appelez `chunksOf` et `copiesOf` une fois l'image chargée.",
        ],
      ],
    ] as const;
    for (const [file, rules, before, said] of pages) {
      const section = flat(read(file).split(rules)[1]?.split(/^### /m)[0] ?? "");
      expect(
        said.filter((words) => !section.includes(words)),
        file,
      ).toEqual([]);
      expect(section, file).not.toContain(before);
    }
  });

  it("the example compiles and places both alike", () => {
    const fences = [EN, FR].flatMap((file) =>
      extractFences(read(file), file).filter((fence) => fence.tag === "check"),
    );
    const examples = fences.filter((fence) => fence.code.includes("buildTilemapPhysicsChunks"));
    const words = [
      "buildTilemapPhysicsChunks(level)",
      "useTiles({ grid: level,",
      "origin: { x, y }",
      "at: [x, y]",
      "(640, 360)",
      "parallax: [0.5, 0.5], at: [-320, -180]",
    ];

    expect(examples.map((fence) => fence.file)).toEqual([EN, FR]);
    for (const fence of examples) {
      expect(words.filter((word) => !fence.code.includes(word))).toEqual([]);
    }
    expect(checkFences(fences)).toEqual([]);
  }, 120_000);

  it("the walls of the example leave with its scene", () => {
    for (const file of [EN, FR]) {
      const example = extractFences(read(file), file).find((fence) =>
        fence.code.includes("createTilemapChunkOrchestrator"),
      );
      const code = flat(example?.code ?? "");

      expect(code).toContain("onEnter(() => walls.syncVisibleChunks(chunks.chunks));");
      expect(code).toContain("onExit(() => walls.dispose());");
    }
  });

  it("the lists of entries name the backdrop", () => {
    const adr = "internals-docs/adr/0014-contract-entries.md";
    const app = "{ visual?: string, hud?: string, backdrop?: string }";
    const written = "`#gwen/visual`, `#gwen/hud`, `#gwen/backdrop`";

    expect(
      absent([
        [adr, "| `#gwen/backdrop` |"],
        ["packages/schema/README.md", "`BackdropEntry`, `Look` (types only"],
        ["docs/api/app.md", app],
        ["docs/fr/api/app.md", app],
        ["docs/api/app.md", written],
        ["docs/fr/api/app.md", written],
        ["docs/api/app.md", "`visual`, `hud` and `backdrop` are there with no module too."],
        ["docs/fr/api/app.md", "`visual`, `hud` et `backdrop` y sont aussi sans module."],
      ]),
    ).toEqual([]);
  });
});
