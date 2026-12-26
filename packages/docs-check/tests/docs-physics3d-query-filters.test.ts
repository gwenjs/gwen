/** `groups` and `ignore` of the 3D queries are documented on the four pages, EN and FR. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const EN_RULE = "With both `groups` and `mask`, `groups` is used";
const FR_RULE = "Avec `groups` et `mask`, c'est `groups` qui est utilisé";

/** The guide pages name no mask: their rule is when a composable reads each filter. */
const EN_GUIDE_RULE = "A composable reads `groups` once, at its call, and `ignore` at each step.";
const FR_GUIDE_RULE =
  "Un composable lit `groups` une seule fois, à son appel, et `ignore` à chaque pas.";

const PAGES: readonly (readonly [file: string, rule: string])[] = [
  ["docs/api/physics3d.md", EN_RULE],
  ["docs/fr/api/physics3d.md", FR_RULE],
  ["docs/physics/physics3d-composables.md", EN_GUIDE_RULE],
  ["docs/fr/physics/physics3d-composables.md", FR_GUIDE_RULE],
];

const read = (file: string): string =>
  readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

describe("physics3d query filter documentation", () => {
  it("3d groups and ignore documented", () => {
    const pages = PAGES.map(([file, rule]) => {
      const markdown = read(file);
      const examples = extractFences(markdown, file).filter(
        (fence) =>
          fence.tag === "check" && fence.code.includes("groups:") && fence.code.includes("ignore:"),
      );
      return {
        file,
        rule: markdown.includes(rule),
        options: ["`groups`", "`ignore`"].filter((name) => markdown.includes(name)),
        examples: examples.length,
        failures: checkFences(examples).map((failure) => failure.message),
      };
    });
    expect(pages).toEqual(
      PAGES.map(([file]) => ({
        file,
        rule: true,
        options: ["`groups`", "`ignore`"],
        examples: 1,
        failures: [],
      })),
    );
  }, 60_000);
});
