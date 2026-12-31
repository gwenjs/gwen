/**
 * Tests @gwenjs/vite
 * The EN and FR docs name the `optimizer` key of `gwen.config.ts`, and keep no older claim.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string): string => readFileSync(`${repoRoot}${file}`, "utf8");

/** What a page or a JSDoc said before the key, and before `false` stopped the query hoisting. */
const FALSE_NOW: ReadonlyArray<readonly [string, string]> = [
  ["docs/api/vite.md", "`optimizer: false` leaves the pipeline unchanged"],
  ["docs/fr/api/vite.md", "`optimizer: false` laisse"],
  ["docs/advanced/build-pipeline.md", "lists the units that always run"],
  ["docs/fr/advanced/build-pipeline.md", "liste les unités qui s'exécutent toujours"],
  ["packages/vite/src/types.ts", "`false` leaves the pipeline unchanged"],
  ["packages/vite/README.md", "gwen:hoist-chunk-columns is registered. optimizer: false opts out."],
];

/** The pages whose text on the optimizer has to say that `false` also stops the query hoisting. */
const HOISTING_PAGES = [
  "docs/api/vite.md",
  "docs/advanced/build-pipeline.md",
  "docs/advanced/performance.md",
];

describe("optimizer key docs", () => {
  it("EN and FR document the key", () => {
    for (const lang of ["", "fr/"]) {
      const section = read(`docs/${lang}advanced/vite-config.md`)
        .split(/^## /m)
        .find((part) => part.split("\n")[0]?.includes("{#optimizer}"));
      for (const word of [
        "gwen.config.ts",
        "optimizer: false",
        "chunk.get(Def)",
        "gwen({ optimizer })",
      ]) {
        expect(section ?? "", `${lang}vite-config ${word}`).toContain(word);
      }
      const row = read(`docs/${lang}api/app.md`)
        .split("\n")
        .find((line) => line.startsWith("| `optimizer` |"));
      expect(row, `${lang}api/app`).toContain("`boolean \\| { debug?: boolean }`");
    }
    for (const [file, phrase] of FALSE_NOW) expect(read(file), file).not.toContain(phrase);
    for (const page of HOISTING_PAGES) {
      for (const file of [page, page.replace("docs/", "docs/fr/")]) {
        expect(read(file), file).toContain("/advanced/vite-config#optimizer");
      }
    }
  });
});
