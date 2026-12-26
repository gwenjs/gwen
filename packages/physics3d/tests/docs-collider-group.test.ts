/**
 * The composables and API pages, English and French, say that every 3D collider takes a `group`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (page: string): string => readFileSync(path.join(repoRoot, page), "utf8");

/** The paragraph of `page` that opens with `start`. */
const paragraph = (page: string, start: string): string =>
  read(page)
    .split(/\n\s*\n/)
    .find((text) => text.startsWith(start)) ?? "";

/** The text of the section `title`, up to the next one. */
const section = (page: string, title: string): string =>
  read(page).split(`\n## ${title}\n`)[1]?.split("\n## ")[0] ?? "";

/** The code block of `page` that declares `start`. */
const declaration = (page: string, start: string): string =>
  read(page)
    .split("```")
    .find((block) => block.includes(start)) ?? "";

const COMPOSABLES = [
  {
    page: "docs/physics/physics3d-composables.md",
    title: "Collision groups",
    says: "Every 3D collider takes a `group`; a compound takes one for all its shapes.",
    starts: ["**Convex**", "**Heightfield**", "**Mesh**", "**Compound**"],
  },
  {
    page: "docs/fr/physics/physics3d-composables.md",
    title: "Groupes de collision",
    says: "Chaque collider 3D prend un `group` ; un compound en prend un seul pour toutes ses formes.",
    starts: ["**Convexe**", "**Heightfield**", "**Mesh**", "**Compound**"],
  },
];

const API = [
  {
    page: "docs/api/physics3d.md",
    starts: ["Puts a box", "Puts a sphere", "Puts a capsule", "Adds a trimesh"],
  },
  {
    page: "docs/fr/api/physics3d.md",
    starts: [
      "Met une boîte",
      "Met une sphère",
      "Met une capsule",
      "Ajoute un collider de maillage",
    ],
  },
];

const DECLARED = [
  "declare function useConvexCollider(",
  "declare function useMeshCollider(options",
];

describe("physics3d pages on collision groups", () => {
  it("the pages name group on every 3d collider", () => {
    const found = [
      ...COMPOSABLES.map(({ page, title, says, starts }) => ({
        page,
        says: section(page, title).includes(says),
        names: starts.map((start) => paragraph(page, start).includes("`group`")),
      })),
      ...API.map(({ page, starts }) => ({
        page,
        lists: starts.map((start) => paragraph(page, start).includes("`group`")),
        declares: DECLARED.map((start) =>
          declaration(page, start).includes("group?: PhysicsGroup"),
        ),
      })),
    ];
    const all = [true, true, true, true];
    expect(found).toEqual([
      ...COMPOSABLES.map(({ page }) => ({ page, says: true, names: all })),
      ...API.map(({ page }) => ({ page, lists: all, declares: [true, true] })),
    ]);
  });
});
