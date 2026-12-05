import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("actor pool page — a destroyAll whose release or despawn throws", () => {
  it.each([
    {
      file: "docs/advanced/actor-pool.md",
      sentence:
        "If a release or a despawn throws during `destroyAll()`, every other slot is still despawned, the pool counters are reset, and `destroyAll()` rethrows the first error. When the pool calls `destroyAll()` itself (`engine:stop`, scene exit), the error is emitted on the engine error bus instead.",
    },
    {
      file: "docs/fr/advanced/actor-pool.md",
      sentence:
        "Si un release ou un despawn lève une erreur pendant `destroyAll()`, tous les autres slots sont quand même détruits, les compteurs du pool sont remis à zéro, et `destroyAll()` relance la première erreur. Quand le pool appelle lui-même `destroyAll()` (`engine:stop`, sortie de scène), l'erreur est émise sur le bus d'erreurs du moteur.",
    },
  ])(
    "$file says destroyAll despawns every slot, resets the counters and rethrows the first error",
    ({ file, sentence }) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
      expect(page).toContain(sentence);
    },
  );
});
