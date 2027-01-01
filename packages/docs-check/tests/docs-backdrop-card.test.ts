/** "A wrong map" of `#gwen/backdrop`, EN and FR: a map with too many tiles for the card. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

it("a map too big for the card is a wrong map", () => {
  for (const [file, heading, card, errors, nothing] of [
    ["docs/api/backdrop.md", "## A wrong map", "graphics card", "one error on", "nothing is drawn"],
    [
      "docs/fr/api/backdrop.md",
      "## Une carte fausse",
      "carte graphique",
      "une erreur sur",
      "rien n'est dessiné",
    ],
  ] as const) {
    const page = readFileSync(`${REPO_ROOT}${file}`, "utf8");
    const section = page.split(`\n${heading}\n`)[1]?.split("\n## ")[0] ?? "";
    const row = section.split("\n").find((line) => line.startsWith("|") && line.includes(card));
    // The cells of development, then of production.
    const cells = row?.split("|").slice(2, 4) ?? [];
    expect(cells, file).toHaveLength(2);
    for (const cell of cells) {
      expect(cell, file).toContain(`${errors} \`engine.errors\``);
      expect(cell, file).toContain(nothing);
    }
    expect(row, file).toContain("three.js");
  }
});
