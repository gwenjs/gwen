import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/api/physics-core.md";
const FR = "docs/fr/api/physics-core.md";

/** The lines of the `## Migration` section of `rel`, up to the next `## ` heading. */
const migration = (rel: string): string[] =>
  (readFileSync(path.join(root, rel), "utf8").split("\n## Migration")[1] ?? "")
    .split("\n## ")[0]
    ?.split("\n") ?? [];

/** A page, then the words one Migration row must hold: the 2D change, then the 3D change. */
const ROWS = [
  [EN, "`onContact` (2D)", "outside an actor", "OUTSIDE_ACTOR_CONTEXT"],
  [EN, "`onContact` (3D)", "inside an actor", "`entityId`"],
  [FR, "`onContact` (2D)", "hors d'un acteur", "OUTSIDE_ACTOR_CONTEXT"],
  [FR, "`onContact` (3D)", "dans un acteur", "`entityId`"],
] as const;

describe("physics-core contact migration", () => {
  it("Migration names both onContact behaviour changes, EN and FR", () => {
    const missing = ROWS.filter(
      ([rel, ...words]) => !migration(rel).some((line) => words.every((w) => line.includes(w))),
    ).map(([rel, first]) => `${rel}: ${first}`);
    expect(missing).toEqual([]);
  });
});
