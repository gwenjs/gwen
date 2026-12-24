import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const pages = [
  {
    file: "docs/essentials/actors.md",
    paragraph:
      "An actor can end while it starts: by `despawn` or `destroyEntity` on its id, called by itself, by a game event handler or by the `entity:spawn` handler of another entity. In the factory this is a request: `destroyEntity` returns `true`, the factory runs to its end with the entity alive, then the actor ends as by `despawn`, and no `onFactoryEnd`, `onStart` or frame callback runs. In `onFactoryEnd` or `onStart` the actor ends at once and the next callbacks do not run. `spawn()` then returns the id of a dead entity. A cleanup that throws there throws as the factory does.",
  },
  {
    file: "docs/fr/essentials/actors.md",
    paragraph:
      "Un acteur peut se terminer pendant son démarrage : par `despawn` ou `destroyEntity` sur son id, appelé par lui-même, par un gestionnaire d'événement de jeu ou par le gestionnaire `entity:spawn` d'une autre entité. Dans la factory, c'est une demande : `destroyEntity` retourne `true`, la factory va jusqu'au bout avec l'entité vivante, puis l'acteur se termine comme par `despawn`, et aucun `onFactoryEnd`, `onStart` ni callback de frame ne s'exécute. Dans `onFactoryEnd` ou `onStart`, l'acteur se termine aussitôt et les callbacks suivants ne s'exécutent pas. `spawn()` retourne alors l'id d'une entité morte. Un cleanup qui lève à ce moment lève comme la factory.",
  },
];

describe("actors page — an actor that ends while it starts", () => {
  it("end in start", () => {
    const found = pages.map(({ file, paragraph }) =>
      readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ").includes(paragraph),
    );
    expect(found).toEqual([true, true]);
  });
});
