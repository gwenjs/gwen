/** The service table of the physics2d pages says when a shared chunk key warns. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("physics2d shared tilemap key docs", () => {
  it.each(["docs/api/physics2d.md", "docs/fr/api/physics2d.md"])(
    "api page %s tells when a shared key warns",
    (rel) => {
      const french = rel.startsWith("docs/fr/");
      const row = readFileSync(path.join(repoRoot, rel), "utf8")
        .split("\n")
        .find((line) => line.startsWith("| `loadTilemapPhysicsChunk` |"));
      expect(row, `${rel} has no loadTilemapPhysicsChunk row`).toBeDefined();
      expect(row).toContain("`PHYSICS2D:TILEMAP_KEY_SHARED`");
      expect(row).toMatch(french ? /un autre `x` ou `y`/ : /another `x` or `y`/);
      expect(row).toMatch(
        french
          ? /sans `name` au même endroit[^.|]*aucun avertissement/
          : /no `name` at the same place[^.|]*no warning/,
      );
    },
  );
});
