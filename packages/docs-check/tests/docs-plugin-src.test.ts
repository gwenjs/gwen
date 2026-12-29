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
