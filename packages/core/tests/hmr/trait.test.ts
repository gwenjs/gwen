/** A reader made before a hot swap reads what the new body gave. */
import { describe, expect, it } from "vitest";

import * as actorEntry from "../../src/actor/index";
import {
  defineActor,
  definePrefab,
  defineTrait,
  useActor,
  useTrait,
  useTraitOf,
} from "../../src/actor/index";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { createEngine } from "../../src/node.js";

const prefab = definePrefab([]);

describe.runIf(__GWEN_DEV__)("useTraitOf and hotReplaceActor", () => {
  it("hot swap", async () => {
    // Fails on an assertion, not on a TypeError, where the composables are absent.
    expect(actorEntry).toHaveProperty("defineTrait");
    const engine = await createEngine();
    try {
      const trait = defineTrait<{ tag: string }>("swapped");
      const unit = (tag?: string) =>
        defineActor("TraitUnit", prefab, () => {
          if (tag !== undefined) useTrait(trait, { tag });
        });
      const Unit = unit("old");
      await engine.use(Unit.plugin);
      const read = engine.run(() => useTraitOf(trait));
      const id = engine.run(() => useActor(Unit).spawn());
      const before = read(id)?.tag;
      await hotReplaceActor(Unit, unit("new"));
      const swapped = read(id)?.tag;
      await hotReplaceActor(Unit, unit());
      expect([before, swapped, read(id)]).toEqual(["old", "new", undefined]);
    } finally {
      await engine.stop();
    }
  });
});
