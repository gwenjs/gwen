/** A lookup made before a hot swap reads the new api. */
import { describe, expect, it } from "vitest";

import * as actorEntry from "../../src/actor/index";
import { defineActor, definePrefab, useActor, useActorLookup } from "../../src/actor/index";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { createEngine } from "../../src/node.js";

const prefab = definePrefab([]);

describe.runIf(__GWEN_DEV__)("useActorLookup and hotReplaceActor", () => {
  it("hot swap", async () => {
    // Fails on an assertion, not on a TypeError, where the composable is absent.
    expect(actorEntry).toHaveProperty("useActorLookup");
    const engine = await createEngine();
    try {
      const Unit = defineActor("LookupUnit", prefab, () => ({ tag: "old" }));
      const Unit2 = defineActor("LookupUnit", prefab, () => ({ tag: "new" }));
      await engine.use(Unit.plugin);
      const units = engine.run(() => useActorLookup(Unit));
      const id = engine.run(() => useActor(Unit).spawn());
      const before = units.get(id)?.tag;

      await hotReplaceActor(Unit, Unit2);

      expect([before, units.get(id)?.tag]).toEqual(["old", "new"]);
    } finally {
      await engine.stop();
    }
  });
});
