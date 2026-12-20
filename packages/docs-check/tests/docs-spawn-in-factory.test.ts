import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function page(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
}

const EN =
  "A scene factory must not call `spawn()` or `spawnOnce()` of a `useActor()` handle: it throws `CORE:SCENE_SPAWN_IN_FACTORY`. Spawn from `onEnter`.";
const FR =
  "Une fabrique de scène ne doit pas appeler `spawn()` ni `spawnOnce()` d'une poignée `useActor()` : elle lève `CORE:SCENE_SPAWN_IN_FACTORY`. Faites le spawn dans `onEnter`.";

describe("docs of the spawn in a scene factory", () => {
  it("the errors pages and the scenes and actors pages name SCENE_SPAWN_IN_FACTORY in EN and FR", () => {
    const found = {
      errorsEn: page("docs/api/errors.md").includes("{#core-scene-spawn-in-factory}"),
      errorsFr: page("docs/fr/api/errors.md").includes("{#core-scene-spawn-in-factory}"),
      scenesEn: page("docs/essentials/scenes.md").includes(EN),
      scenesFr: page("docs/fr/essentials/scenes.md").includes(FR),
      actorsEn: page("docs/essentials/actors.md").includes(EN),
      actorsFr: page("docs/fr/essentials/actors.md").includes(FR),
    };
    expect(found).toEqual({
      errorsEn: true,
      errorsFr: true,
      scenesEn: true,
      scenesFr: true,
      actorsEn: true,
      actorsFr: true,
    });
  });
});
