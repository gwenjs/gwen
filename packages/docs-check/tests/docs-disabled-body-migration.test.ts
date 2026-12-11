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

/** A page, then the words the 2D disabled-body row must hold. */
const ROWS = [
  [EN, "`physics2d:body-disabled`", "engine"],
  [FR, "`physics2d:body-disabled`", "moteur"],
] as const;

describe("physics-core disabled-body migration", () => {
  it("Migration names the 2D no-engine change, EN and FR", () => {
    const missing = ROWS.filter(
      ([rel, ...words]) => !migration(rel).some((line) => words.every((w) => line.includes(w))),
    ).map(([rel, first]) => `${rel}: ${first}`);
    expect(missing).toEqual([]);
  });
});
