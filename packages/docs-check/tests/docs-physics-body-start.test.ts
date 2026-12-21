import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("physics composables pages", () => {
  const pages = [
    {
      file: "docs/physics/physics3d-composables.md",
      sentence:
        "A body starts at the pose of the actor's 3D node, or at its `initialPosition` and `initialRotation` when you give them. A pool acquire puts it at the node pose again, and a reused `dynamic` or `kinematic` body starts still.",
    },
    {
      file: "docs/fr/physics/physics3d-composables.md",
      sentence:
        "Un corps démarre à la pose du nœud 3D de l'acteur, ou à son `initialPosition` et son `initialRotation` quand vous les donnez. Un `acquire` du pool le remet à la pose du nœud, et un corps `dynamic` ou `kinematic` réutilisé démarre à l'arrêt.",
    },
    {
      file: "docs/physics/physics2d-composables.md",
      sentence:
        "A reused `kinematic` body starts still: its velocities are zero at each pool acquire, and a velocity set in `onReset` is kept.",
    },
    {
      file: "docs/fr/physics/physics2d-composables.md",
      sentence:
        "Un corps `kinematic` réutilisé démarre à l'arrêt : ses vitesses sont nulles à chaque `acquire` du pool, et une vitesse posée dans `onReset` est conservée.",
    },
  ];

  it("the physics composables pages say a body starts at the node pose", () => {
    const missing = pages
      .filter(
        ({ file, sentence }) =>
          !readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ").includes(sentence),
      )
      .map(({ file }) => file);
    expect(missing).toEqual([]);
  });
});
