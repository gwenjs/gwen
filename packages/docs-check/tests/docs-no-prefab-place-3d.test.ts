/** The pages say how an actor with no prefab is placed in 3D, and what a 2D game gives. EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { runSnippet } from "../src/run.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  {
    actors: "docs/essentials/actors.md",
    prefabs: "docs/essentials/prefabs.md",
    pool: "docs/advanced/actor-pool.md",
    needsNone: "An actor with no prefab needs no `set.at3d`",
    flatGame: "A 2D game on a 3D engine gives two numbers",
    listed: "A `definePrefab([])` is a prefab",
    reused: "puts its 3D node back at 0,0,0, unrotated, at scale 1",
  },
  {
    actors: "docs/fr/essentials/actors.md",
    prefabs: "docs/fr/essentials/prefabs.md",
    pool: "docs/fr/advanced/actor-pool.md",
    needsNone: "Un acteur sans prefab n'a pas besoin de `set.at3d`",
    flatGame: "Un jeu 2D sur un moteur 3D donne deux nombres",
    listed: "Un `definePrefab([])` est un prefab",
    reused: "remet son nœud 3D en 0,0,0, sans rotation, à l'échelle 1",
  },
];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

describe("docs, an actor with no prefab placed in 3D", () => {
  it("no prefab places in 3D", async () => {
    for (const page of PAGES) {
      const actors = read(page.actors);
      const prefabs = read(page.prefabs);
      const found = {
        actors: [page.needsNone, page.flatGame].filter((text) => !actors.includes(text)),
        prefabs: [page.needsNone, page.flatGame, page.listed].filter(
          (text) => !prefabs.includes(text),
        ),
        pool: read(page.pool).includes(page.reused),
      };
      expect([page.actors, found]).toEqual([page.actors, { actors: [], prefabs: [], pool: true }]);

      // The one example: no prefab, three numbers, and the height the factory reads.
      const examples = extractFences(actors, page.actors).filter(
        (fence) => fence.tag === "run" && fence.code.includes("spawn({ at: [1, 2, 3] })"),
      );
      expect([page.actors, examples.length]).toEqual([page.actors, 1]);
      for (const example of examples) {
        expect(example.code).not.toContain("definePrefab");
        expect(example.code).toContain("assert.equal(height, 3)");
        await runSnippet(example.code, example.file, example.line);
      }
    }
  });
});
