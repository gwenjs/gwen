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

/** A page, a name for the row, then the words its line must hold: dt rule, inactive `applyForce`, leftover force. */
const ROWS = [
  [EN, "dt rule", "2D force", "`dt`"],
  [EN, "inactive applyForce", "2D `applyForce`", "disabled"],
  [EN, "leftover force", "leftover", "`enable()`"],
  [FR, "dt rule", "Force 2D", "`dt`"],
  [FR, "inactive applyForce", "`applyForce` 2D", "désactivé"],
  [FR, "leftover force", "restante", "`enable()`"],
] as const;

describe("physics-core body lifecycle migration", () => {
  it("Migration names the three 2D force changes, EN and FR", () => {
    const found = ROWS.map(([rel, name, ...words]) => ({
      name: `${rel}: ${name}`,
      index: migration(rel).findIndex((line) => words.every((w) => line.includes(w))),
    }));
    expect(found.filter((row) => row.index < 0).map((row) => row.name)).toEqual([]);
    for (const page of [EN, FR]) {
      const lines = found.filter((row) => row.name.startsWith(page)).map((row) => row.index);
      expect(new Set(lines).size, `${page} rows share a line`).toBe(3);
    }
  });
});
