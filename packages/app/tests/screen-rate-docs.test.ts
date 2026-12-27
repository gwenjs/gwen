/**
 * @file What the pages and the type say of the loop defaults of a game, EN and FR.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const textOf = (file: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${file}`, import.meta.url)), "utf-8");

const API = ["docs/api/app.md", "docs/fr/api/app.md"] as const;
const GUIDE = ["docs/essentials/engine.md", "docs/fr/essentials/engine.md"] as const;

/** The default of each key, as the tables write it, EN then FR. */
const DEFAULTS = [
  ["targetFPS", "`0`, or `60` with `loop: 'external'`", "`0`, ou `60` avec `loop: 'external'`"],
  ["physicsHz", "`60`, or `0` with `loop: 'external'`", "`60`, ou `0` avec `loop: 'external'`"],
  [
    "maxCatchupSteps",
    "`Math.max(2, Math.ceil(physicsHz / 15))` (`4` at 60 Hz), or `2` with `loop: 'external'`",
    "`Math.max(2, Math.ceil(physicsHz / 15))` (`4` à 60 Hz), ou `2` avec `loop: 'external'`",
  ],
] as const;

/** The cells of the table row of `engine.<key>`. */
function rowOf(file: string, key: string): string[] {
  const row = textOf(file)
    .split("\n")
    .find((line) => line.startsWith(`| \`engine.${key}\` |`));
  return (row ?? "").split(" | ");
}

/** What the guide says in its loop section: the new pace, its limit and the way back. */
const SAID = [
  [
    GUIDE[0],
    "## Loop Modes",
    [
      "The fixed timestep is the default",
      "`targetFPS: 60`",
      "`targetFPS: 60, physicsHz: 0`",
      "`createEngine` keeps its own defaults",
      "`maxCatchupSteps` is `4`",
      "For a jump or a shot, read the press, not the hold: `isJustPressed` of a key (`useKeyboard`), `isJustTriggered` of an action (`useAction`).",
      "A press shorter than a step gives it true and `isPressed` false at the next step.",
      "To walk, `isPressed` is right.",
      "That cost follows `maxEntities`: a lower `maxEntities` lowers it.",
      "At 15 pictures a second or less the game slows down (15 pictures: 52.5 steps a second).",
      "A higher `maxCatchupSteps` avoids it.",
      "A game whose step costs more than one picture of a 60 Hz screen draws less often: `maxCatchupSteps: 2` or `physicsHz: 0` helps.",
    ],
  ],
  [
    GUIDE[1],
    "## Modes de boucle",
    [
      "Le pas fixe est le défaut",
      "`targetFPS: 60`",
      "`targetFPS: 60, physicsHz: 0`",
      "`createEngine` garde ses propres défauts",
      "`maxCatchupSteps` vaut `4`",
      "Pour un saut ou un tir, lisez l'appui, pas le maintien : `isJustPressed` d'une touche (`useKeyboard`), `isJustTriggered` d'une action (`useAction`).",
      "Un appui plus court qu'un pas le donne vrai et `isPressed` faux au pas suivant.",
      "Pour marcher, `isPressed` convient.",
      "Ce coût suit `maxEntities` : un `maxEntities` plus bas le réduit.",
      "À 15 images par seconde ou moins, le jeu ralentit (15 images : 52.5 pas par seconde).",
      "Un `maxCatchupSteps` plus haut l'évite.",
      "Un jeu dont le pas coûte plus qu'une image d'un écran à 60 Hz dessine moins souvent : `maxCatchupSteps: 2` ou `physicsHz: 0` aide.",
    ],
  ],
] as const;

describe("docs of the loop defaults", () => {
  it("tables of defaults", () => {
    for (const [key, ...wanted] of DEFAULTS) {
      for (const [index, file] of API.entries()) {
        expect(rowOf(file, key)[2], `${file} ${key}`).toBe(wanted[index]);
      }
      for (const [index, file] of GUIDE.entries()) {
        const prefix = index === 0 ? "Default" : "Défaut";
        expect(rowOf(file, key)[2], `${file} ${key}`).toContain(`${prefix} ${wanted[index]}`);
      }
    }
  });

  it("limit and way back", () => {
    for (const [file, heading, said] of SAID) {
      const [, after = ""] = textOf(file).split(`\n${heading}\n`);
      const [section = ""] = after.split(/^## /m);
      for (const words of said) expect(section, file).toContain(words);
    }
    // A game copied from the pages gets no limit.
    for (const file of [...API, ...GUIDE]) {
      const examples = (textOf(file).match(/^```ts[^\n]*\n[\s\S]*?^```$/gm) ?? []).filter((fence) =>
        fence.includes("defineConfig("),
      );
      expect(examples.length, file).toBeGreaterThan(0);
      expect(
        examples.filter((fence) => fence.includes("targetFPS")),
        file,
      ).toEqual([]);
    }
  });

  it("engine field comment", () => {
    const [above = ""] = textOf("packages/app/src/types.ts").split(
      "engine?: Partial<GwenEngineConfig>;",
    );
    const doc = above.slice(above.lastIndexOf("/**")).replace(/\s*\*\s*/g, " ");
    expect(doc).not.toContain("Omitted fields keep the engine defaults");
    expect(doc).toContain("`physicsHz` 60");
    expect(doc).toContain("`Math.max(2, Math.ceil(physicsHz / 15))`");
  });
});
