import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("actors page — a despawn whose child throws", () => {
  it.each([
    {
      file: "docs/essentials/actors.md",
      sentence:
        "If a child throws while its parent is despawned, the other children are still despawned (or released if pooled), the parent still runs `onDestroy`, disposes its scope and is destroyed, and the first error is rethrown. Later errors are logged. When the scene exit despawns the instances of `useActor()`, the first error is emitted on the engine error bus instead.",
    },
    {
      file: "docs/fr/essentials/actors.md",
      sentence:
        "Si un enfant lève une erreur pendant le despawn de son parent, les autres enfants sont quand même détruits (ou rendus à leur pool s'ils sont poolés), le parent exécute quand même `onDestroy`, libère son scope et est détruit, et la première erreur est relancée. Les erreurs suivantes sont journalisées. Quand la sortie de scène détruit les instances de `useActor()`, la première erreur est émise sur le bus d'erreurs du moteur.",
    },
  ])(
    "$file says despawn finishes every child, runs onDestroy and rethrows the first error",
    ({ file, sentence }) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
      expect(page).toContain(sentence);
    },
  );
});
