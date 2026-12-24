/** Dev only: after a hot swap, the `release()` of the new factory works. */
import { describe, expect, it } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { useSelf } from "../../src/actor/runtime/use-self";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { createEngine } from "../../src/node.js";
import { defineComponent, Types } from "../../src/schema";

const Hp = defineComponent({ name: "HotSelfHp", schema: { hp: Types.f32 } });
const prefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);

/** `swapped` is the new factory: its `leave()` releases the actor, the old one does nothing. */
const actor = (name: string, swapped: boolean) =>
  defineActor(name, prefab, () => {
    const self = swapped ? useSelf() : undefined;
    return { leave: (): void => self?.release() };
  });

describe.runIf(__GWEN_DEV__)("useSelf and a hot swap", () => {
  it("releases after a hot swap", async () => {
    const engine = await createEngine();
    try {
      await engine.startExternal();
      const Pooled = actor("HotSelfPooled", false);
      const Plain = actor("HotSelfPlain", false);
      const Pool = defineActorPool(Pooled, { size: 1 });
      await engine.use(Pooled._plugin);
      await engine.use(Plain._plugin);
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const pooled = pool.acquire();
      const plain = engine.run(() => Plain._plugin.spawn());

      await hotReplaceActor(Pooled, actor("HotSelfPooled", true));
      await hotReplaceActor(Plain, actor("HotSelfPlain", true));
      Pooled._instances.get(pooled)?.api?.leave();
      Plain._instances.get(plain)?.api?.leave();
      const before = [pool.stats().active, engine.isAlive(plain)];
      await engine.advance(1 / 60);

      expect([before, pool.stats().active, engine.isAlive(pooled)]).toEqual([[1, false], 0, true]);
    } finally {
      await engine.stop();
    }
  });
});
