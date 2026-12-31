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

  it("a hot swap that throws leaves nothing", async () => {
    expect(actorEntry).toHaveProperty("defineTrait");
    const engine = await createEngine();
    try {
      const trait = defineTrait<{ tag: string }>("broken-swap");
      const unit = (tag: string, broken: boolean) =>
        defineActor("TraitBroken", prefab, () => {
          useTrait(trait, { tag });
          if (broken) throw new Error("boom");
        });
      const Unit = unit("old", false);
      await engine.use(Unit.plugin);
      const read = engine.run(() => useTraitOf(trait));
      const id = engine.run(() => useActor(Unit).spawn());
      const before = read(id)?.tag;
      const report = await hotReplaceActor(Unit, unit("half", true));
      const applied = expect.objectContaining({ status: "applied", failed: 1 });
      expect([before, report, read(id)]).toEqual(["old", applied, undefined]);
    } finally {
      await engine.stop();
    }
  });
});
