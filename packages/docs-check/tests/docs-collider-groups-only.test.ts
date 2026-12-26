/** The 3D API pages, English and French, and the examples of the sources give a collider no
 * `layer` and no `mask`. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PAGES = ["docs/api/physics3d.md", "docs/fr/api/physics3d.md"];

/** `layer` or `mask` written as an option: in backticks, or as a key in code. */
const OPTION = /`(layer|mask)\??`|(?<![\w.])(layer|mask)\??:/;

/** A body and a query have none either: the sentences that say so stay. */
const ABSENT = [
  "no `layer` and no `mask`",
  "ni `layer` ni `mask`",
  "No query takes `layer` or `mask`",
  "Aucune requête ne prend `layer` ni `mask`",
  "With both `groups` and `mask`, `groups` is used, as a `mask` is never read.",
  "Avec `groups` et `mask`, c'est `groups` qui est utilisé, car un `mask` n'est jamais lu.",
];

const read = (file: string): string =>
  readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

/** The TSDoc block right above the line `head` starts, in `file`. */
function tsdoc(file: string, head: string): string {
  const text = read(file);
  const end = text.indexOf(`\n${head}`);
  expect(end, `${head} is in ${file}`).toBeGreaterThan(0);
  return text.slice(text.lastIndexOf("/**", end), end);
}

/** The lines of `file` that give one of the two options, with their number. */
function giving(file: string): string[] {
  const text = read(file);
  return text.split("\n").flatMap((line, at) => {
    const rest = ABSENT.reduce((kept, sentence) => kept.replaceAll(sentence, ""), line);
    return OPTION.test(rest) ? [`${file}:${at + 1} ${line.slice(0, 80)}`] : [];
  });
}

describe("physics API pages on collider filters", () => {
  it("api pages give colliders a group only", () => {
    expect(PAGES.flatMap(giving)).toEqual([]);
  });
});

describe("physics source examples on collider filters", () => {
  it("source examples give colliders no layer", () => {
    const preload = tsdoc(
      "packages/physics3d/src/plugin/bvh.ts",
      "export function preloadMeshCollider(path",
    );
    const layers = tsdoc(
      "packages/physics3d/src/composables/define-layers.ts",
      "export function defineLayers",
    );
    // The prose of the preload lists the options of its collider, so no mention at all.
    expect(preload.match(/\b(layer|mask)\b.*/g)).toBeNull();
    // The 3D layers keep their own words: only an option in an example is refused.
    expect(layers.match(/(?<![\w.])(layer|mask):.*/g)).toBeNull();
  });
});
