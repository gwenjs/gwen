import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("custom plugin page — a scope dispose whose cleanup throws", () => {
  it.each([
    {
      file: "docs/kit/custom-plugin.md",
      sentence:
        "If a cleanup of an actor or plugin scope throws, the other cleanups still run, and so does the rest of the dispose. The first error is rethrown (a plugin reports it as a teardown error, an actor despawn rethrows it). Later errors are logged, not rethrown. A `withCleanup` disposer follows the same rule: it runs every cleanup in LIFO order, then rethrows the first error and logs the later ones under the tag `withCleanup`.",
    },
    {
      file: "docs/fr/kit/custom-plugin.md",
      sentence:
        "Si un cleanup d'un scope d'acteur ou de plugin lève une erreur, les autres cleanups s'exécutent quand même, ainsi que le reste de la libération. La première erreur est relancée (un plugin la signale comme erreur de teardown, le despawn d'un acteur la relance). Les erreurs suivantes sont journalisées, pas relancées. Un disposer `withCleanup` suit la même règle : il exécute chaque cleanup en ordre LIFO, puis relance la première erreur et journalise les suivantes sous le tag `withCleanup`.",
    },
  ])(
    "$file says a scope dispose runs every cleanup, rethrows the first error and logs the others",
    ({ file, sentence }) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
      expect(page).toContain(sentence);
    },
  );
});
