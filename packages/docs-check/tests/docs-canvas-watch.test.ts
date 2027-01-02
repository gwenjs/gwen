/** What the pages and the sources of renderer-core say of a browser that empties canvases, EN and FR. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string): string => readFileSync(`${REPO_ROOT}${file}`, "utf8");
const flat = (text: string): string => text.replace(/\s+/g, " ");

const PAGES: readonly (readonly [file: string, words: readonly string[]])[] = [
  [
    "docs/api/renderer-core.md",
    [
      "forgets every canvas it keeps",
      "makes NEW canvases",
      "draws again",
      "`createBackdropPainter(onEmptied)`",
      "the browser refuses the canvas then, `fail` gets `RENDERER:CANVAS_UNAVAILABLE`",
      "Firefox: not proved.",
    ],
  ],
  [
    "docs/fr/api/renderer-core.md",
    [
      "oublie tous les canvas qu'il garde",
      "fait de NOUVEAUX canvas",
      "redessine",
      "`createBackdropPainter(onEmptied)`",
      "le navigateur refuse alors le canvas, `fail` reçoit `RENDERER:CANVAS_UNAVAILABLE`",
      "Firefox : non prouvé.",
    ],
  ],
];

it("both pages", () => {
  for (const [file, words] of PAGES) {
    const section = read(file).split("### `createCanvasWatch()`\n")[1] ?? "";
    const said = flat(section.split(/^###? /m)[0] ?? "");
    expect(
      words.filter((one) => !said.includes(one)),
      file,
    ).toEqual([]);
  }
  expect(read("packages/renderer-core/README.md")).toMatch(/^\| `createCanvasWatch` +\|/m);
  // The JSDoc of the painter says what a turned view costs.
  const painter = read("packages/renderer-core/src/backdrop-painter.ts");
  const comment = painter.split("export function createBackdropPainter(")[0]?.split("/**").at(-1);
  expect(flat((comment ?? "").replace(/^\s*\* ?/gm, ""))).toContain(
    "A turned view makes two small objects for each picture",
  );
});

it("hidden loss", () => {
  const limits = [
    [
      "docs/api/renderer-core.md",
      "- A loss while the page is hidden is told when the page is seen again, measured in Chromium; not proved in WebKit.",
    ],
    [
      "docs/fr/api/renderer-core.md",
      "- Une perte pendant que la page est cachée est signalée quand la page est vue de nouveau, mesuré dans Chromium ; non prouvé dans WebKit.",
    ],
  ] as const;
  const missing = limits.filter(([file, line]) => {
    const section = read(file).split("### `createCanvasWatch()`\n")[1] ?? "";
    return !(section.split(/^###? /m)[0] ?? "").split("\n").includes(line);
  });
  expect(missing.map(([file]) => file)).toEqual([]);
});

it("refused witness", () => {
  const said = [
    [
      "docs/api/renderer-core.md",
      [
        "refuse this canvas, or give it already lost",
        "asks again",
        "8 asks at most",
        "after 1, 2, 4, 8, 16 and 32 s",
        "a watch with no painter asks only at `createCanvasWatch`",
        "A timer runs only while the browser refuses, and it asks nothing",
      ],
    ],
    [
      "docs/fr/api/renderer-core.md",
      [
        "refuser ce canvas, ou le donner déjà perdu",
        "le redemande",
        "8 demandes au plus",
        "après 1, 2, 4, 8, 16 et 32 s",
        "une surveillance sans painter ne demande qu'à `createCanvasWatch`",
        "Un minuteur ne tourne que pendant que le navigateur refuse, et il ne demande rien",
      ],
    ],
  ] as const;
  for (const [file, words] of said) {
    const section = read(file).split("### `createCanvasWatch()`\n")[1] ?? "";
    const text = flat(section.split(/^###? /m)[0] ?? "");
    expect(
      words.filter((one) => !text.includes(one)),
      file,
    ).toEqual([]);
  }
});
