import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (file: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${file}`, import.meta.url)), "utf-8");

/** Per language: the plugin page, the path base, the limit, and the errors page. */
const PAGES = [
  [
    "docs/kit/custom-plugin.md",
    "read from the root of the game",
    "that file is taken",
    "docs/api/errors.md",
  ],
  [
    "docs/fr/kit/custom-plugin.md",
    "lu depuis la racine du jeu",
    "c'est ce fichier qui est pris",
    "docs/fr/api/errors.md",
  ],
] as const;

describe("relative plugin src in the docs", () => {
  it("both languages document a relative src", () => {
    for (const [page, base, limit, errors] of PAGES) {
      const text = read(page);
      expect(text, page).toContain(base);
      expect(text, page).toContain("`my-kit/plugin`");
      expect(text, page).toContain("`VITE:PLUGIN_FILE_NOT_FOUND`");
      expect(text, page).toContain(limit);
      expect(read(errors), errors).toContain(
        "### VITE:PLUGIN_FILE_NOT_FOUND {#vite-plugin-file-not-found}",
      );
    }
  });
});

/** Per language: the module page, its next heading, the errors link, and the sentences. */
const MODULE_PAGES = [
  [
    "docs/kit/custom-module.md",
    "### Name Inference",
    "](/api/errors#vite-plugin-file-not-found)",
    [
      "starts with `./` or `../`",
      "read from the root of the game",
      "not read from the folder of the file",
      "nor from the folder of the command",
      "A module of a package writes the name of its package",
    ],
  ],
  [
    "docs/fr/kit/custom-module.md",
    "### Inférence du nom",
    "](/fr/api/errors#vite-plugin-file-not-found)",
    [
      "commence par `./` ou `../`",
      "lu depuis la racine du jeu",
      "pas lu depuis le dossier du fichier",
      "ni depuis le dossier de la commande",
      "Un module d'un paquet écrit plutôt le nom de son paquet",
    ],
  ],
] as const;

describe("relative plugin src on the module page", () => {
  it("both languages of the module page say from where a relative src is read", () => {
    for (const [page, heading, link, sentences] of MODULE_PAGES) {
      const text = read(page);
      const start = text.indexOf('src: "./src/modules/score"');
      const end = text.indexOf(heading);
      expect(start, page).toBeGreaterThan(-1);
      expect(end, page).toBeGreaterThan(start);
      const section = text.slice(start, end);
      for (const sentence of sentences) expect(section, page).toContain(sentence);
      expect(section, page).toContain("`my-kit/plugin`");
      expect(section, page).toContain("`VITE:PLUGIN_FILE_NOT_FOUND`");
      expect(section, page).toContain(link);
    }
  });
});
