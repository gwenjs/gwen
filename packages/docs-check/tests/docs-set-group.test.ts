/**
 * The composables and API pages, English and French, document `setGroup` of a collider handle.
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

/** Whether each line of `page` that starts with `start` names `setGroup`. */
const linesNaming = (page: string, start: string): boolean[] =>
  read(page)
    .split("\n")
    .filter((line) => line.startsWith(start))
    .map((line) => line.includes("`setGroup`") || line.includes("setGroup()"));

const LANGUAGES = [
  {
    root: "docs",
    title: "Collision groups",
    returns: "**Returns:** `",
    handles: "Their handle has",
    lists: "`useBoxCollider`, `useSphereCollider`",
  },
  {
    root: "docs/fr",
    title: "Groupes de collision",
    returns: "**Retourne :** `",
    handles: "Leur handle porte",
    lists: "`useBoxCollider`, `useSphereCollider`",
  },
];

describe("the pages on setGroup", () => {
  it("set pages", () => {
    const found = LANGUAGES.map(({ root, title, returns, handles, lists }) => {
      const composables = ["2d", "3d"].map((dim) => {
        const text = section(`${root}/physics/physics${dim}-composables.md`, title);
        const [prose, ...rest] = text.split("```");
        return {
          says: [prose, ...rest.filter((_, i) => i % 2 === 1)].join("").includes("`setGroup"),
          shows: rest.some((block, i) => i % 2 === 0 && block.includes(".setGroup(Groups.")),
        };
      });
      const api2d = `${root}/api/physics2d.md`;
      const api3d = `${root}/api/physics3d.md`;
      const composables2d = `${root}/physics/physics2d-composables.md`;
      return {
        root,
        composables,
        returns: linesNaming(api2d, returns).filter(Boolean).length,
        handles: linesNaming(composables2d, handles),
        types: ["Box", "Capsule", "Sphere"].flatMap((shape) =>
          linesNaming(composables2d, `- \`${shape}ColliderHandle\``),
        ),
        declared: read(api3d).includes("  setGroup(group: PhysicsGroup): void\n"),
        lists: linesNaming(api3d, lists),
      };
    });

    const page = { says: true, shows: true };
    expect(found).toEqual(
      LANGUAGES.map(({ root }) => ({
        root,
        composables: [page, page],
        returns: 5,
        handles: [true],
        types: [true, true, true],
        declared: true,
        lists: [true],
      })),
    );
  });
});
