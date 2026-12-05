import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("actor pool page — a release whose callback throws", () => {
  it.each([
    {
      file: "docs/advanced/actor-pool.md",
      sentence:
        "If an `onDisable` or `onRelease` callback throws during a release flushed at the end of the frame, the other callbacks still run, the slot still goes back to the pool dormant and available, and `pool:release` still fires. The error is emitted on the engine error bus (`CORE:PLUGIN_RUNTIME_ERROR`, source `pool:<name>`) and the pool keeps releasing on the next frame.",
    },
    {
      file: "docs/fr/advanced/actor-pool.md",
      sentence:
        "Si un callback `onDisable` ou `onRelease` lève une erreur pendant un release appliqué en fin de frame, les autres callbacks s'exécutent quand même, le slot retourne au pool dormant et disponible, et `pool:release` se déclenche. L'erreur est émise sur le bus d'erreurs du moteur (`CORE:PLUGIN_RUNTIME_ERROR`, source `pool:<name>`) et le pool continue de libérer à la frame suivante.",
    },
  ])(
    "$file says a failed release finishes, parks the slot, fires pool:release and emits the error on the bus",
    ({ file, sentence }) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
      expect(page).toContain(sentence);
    },
  );
});
