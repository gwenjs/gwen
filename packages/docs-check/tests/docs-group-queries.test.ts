/**
 * The composables and API pages, English and French, show that a query takes a collision group.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (page: string): string => readFileSync(path.join(repoRoot, page), "utf8");

/** The text of the section `title`, up to the next one. */
const section = (page: string, title: string): string =>
  read(page).split(`\n## ${title}\n`)[1]?.split("\n## ")[0] ?? "";

/** Whether a code block of the section has `groups` with a group, alone or first of a list. */
const showsQuery = (text: string): boolean =>
  text.split("```").some((block, i) => i % 2 === 1 && /groups: \[?Groups\./.test(block));

/** Whether each line of `page` that starts with `start` names `PhysicsGroup`. */
const rowsNaming = (page: string, start: string): boolean[] =>
  read(page)
    .split("\n")
    .filter((line) => line.startsWith(start))
    .map((line) => line.includes("`PhysicsGroup`"));

/** Whether one line of `page` names `groups` and each of `queries`. */
const lists = (page: string, queries: readonly string[]): boolean =>
  read(page)
    .split("\n")
    .some((line) => ["groups", ...queries].every((name) => line.includes(`\`${name}\``)));

const LANGUAGES = [
  { root: "docs", title: "Collision groups" },
  { root: "docs/fr", title: "Groupes de collision" },
];

describe("the pages on the groups of a query", () => {
  it("pages show a query with a group", () => {
    const found = LANGUAGES.map(({ root, title }) => {
      const api2d = `${root}/api/physics2d.md`;
      const api3d = `${root}/api/physics3d.md`;
      return {
        root,
        composables: ["2d", "3d"].map((dim) =>
          showsQuery(section(`${root}/physics/physics${dim}-composables.md`, title)),
        ),
        rows2d: rowsNaming(api2d, "| `groups` |"),
        rows3d: rowsNaming(api3d, "- `groups`"),
        new2d: lists(api2d, ["queryRadius", "queryRect", "pointQuery"]),
        new3d: lists(api3d, ["projectPoint"]),
      };
    });

    expect(found).toEqual(
      LANGUAGES.map(({ root }) => ({
        root,
        composables: [true, true],
        rows2d: [true, true],
        rows3d: [true],
        new2d: true,
        new3d: true,
      })),
    );
  });
});
