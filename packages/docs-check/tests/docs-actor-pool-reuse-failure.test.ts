import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("actor pool page — a reuse whose callback throws", () => {
  it.each([
    {
      file: "docs/advanced/actor-pool.md",
      sentence:
        "If an `onReset` or `onEnable` callback throws during `acquire()`, `onDisable` then `onRelease` run to undo what the acquire started, the slot goes back to the pool dormant and available, and `acquire()` rethrows the original error. `stats()` does not change and `pool:acquire` does not fire.",
    },
    {
      file: "docs/fr/advanced/actor-pool.md",
      sentence:
        "Si un callback `onReset` ou `onEnable` lève une erreur pendant `acquire()`, `onDisable` puis `onRelease` s'exécutent pour défaire ce que l'acquire avait commencé, le slot retourne au pool dormant et disponible, et `acquire()` relance l'erreur d'origine. `stats()` ne change pas et `pool:acquire` ne se déclenche pas.",
    },
  ])(
    "$file says a failed reuse runs onDisable then onRelease, puts the slot back and rethrows the original error",
    ({ file, sentence }) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
      expect(page).toContain(sentence);
    },
  );
});
