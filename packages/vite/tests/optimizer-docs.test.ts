/**
 * Tests @gwenjs/vite
 * The optimizer is on unless `optimizer: false`: the JSDoc, the README and the EN and FR docs say so.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

function read(file: string): string {
  return readFileSync(join(repoRoot, file), "utf8");
}

const OPT_OUT_FILES = [
  "packages/vite/README.md",
  "docs/api/vite.md",
  "docs/fr/api/vite.md",
  "docs/advanced/performance.md",
  "docs/fr/advanced/performance.md",
  "docs/advanced/build-pipeline.md",
  "docs/fr/advanced/build-pipeline.md",
];

const API_PAGES = ["docs/api/vite.md", "docs/fr/api/vite.md"];

const OLD_PHRASES: ReadonlyArray<readonly [string, string]> = [
  ["docs/api/vite.md", "or no option leaves the pipeline unchanged"],
  ["docs/fr/api/vite.md", "ou l'absence d'option laisse"],
  ["docs/advanced/build-pipeline.md", "With `false` or no option they are not registered"],
  ["docs/fr/advanced/build-pipeline.md", "Avec `false` ou sans option"],
];

/** The JSDoc block that sits right above the `optimizer?:` field of a source file. */
function optimizerDoc(file: string): string {
  const text = read(file);
  const field = text.indexOf("  optimizer?: boolean | GwenOptimizerUserOptions;");
  if (field < 0) return "";
  const start = text.lastIndexOf("/**", field);
  return start < 0 ? "" : text.slice(start, field);
}

describe("optimizer default docs", () => {
  it("the README and the EN and FR docs name optimizer: false as the opt-out and the JSDoc says default true", () => {
    for (const file of OPT_OUT_FILES) expect(read(file), file).toContain("optimizer: false");
    for (const file of ["packages/vite/src/types.ts", "packages/vite/src/index.ts"]) {
      const doc = optimizerDoc(file);
      expect(doc, file).toContain("@default true");
      expect(doc, file).not.toContain("@default false");
    }
  });

  it("no doc still says an unset optimizer is off and the api table default is true", () => {
    for (const [file, phrase] of OLD_PHRASES) expect(read(file), file).not.toContain(phrase);
    for (const file of API_PAGES) {
      const row = read(file)
        .split("\n")
        .find((line) => line.startsWith("| `optimizer` |"));
      expect(row, file).toBeDefined();
      const cells = (row ?? "").split(/(?<!\\)\|/).map((cell) => cell.trim());
      // ["", name, type, default, description, ""]
      expect(cells[3], file).toBe("`true`");
    }
    for (const file of ["docs/advanced/performance.md", "docs/fr/advanced/performance.md"]) {
      expect(read(file), file).toContain("optimizer: true");
    }
  });
});

const CHOSEN_SENTENCES: ReadonlyArray<readonly [string, string]> = [
  [
    "docs/api/vite.md",
    "The build also warns of a version out of the range of a kit that the game chose itself, and goes on.",
  ],
  [
    "docs/fr/api/vite.md",
    "Le build avertit aussi d'une version hors de la plage d'un kit que le jeu a choisie lui-même, et continue.",
  ],
];

describe("chosen version docs", () => {
  it("the Vite pages say a chosen version out of range is warned", () => {
    for (const [file, sentence] of CHOSEN_SENTENCES) {
      const section = read(file).split("## `gwen(options?)`")[1]?.split("\n---")[0];
      expect(section, file).toContain(sentence);
    }
  });
});
