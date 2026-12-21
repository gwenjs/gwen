/**
 * Prefab composition: one slot per component at its first place, later defaults win, and each
 * prefab expands once. Real WASM, public API only.
 */
import { describe, expect, it } from "vitest";

import { defineActor, definePrefab } from "../../src/actor/index.js";
import { defineComponent, Types } from "../../src/index.js";
import { createRealEngine } from "./harness.js";

const Hp = defineComponent({ name: "PrefabOrderHp", schema: { hp: Types.f32 } });
const Pos = defineComponent({ name: "PrefabOrderPos", schema: { x: Types.f32, y: Types.f32 } });

const Base = definePrefab([{ def: Hp, defaults: { hp: 10 } }]);
const Boss = definePrefab([Base, { def: Hp, defaults: { hp: 500 } }]);
const Mover = definePrefab([Base, { def: Pos, defaults: { x: 9, y: 1 } }]);

describe("prefab composition order (real WASM)", () => {
  it("a base listed after a derived prefab does not undo the derived override", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 16 });
    try {
      const Actor = defineActor("prefab-order-boss-base", definePrefab([Boss, Base]), () => ({}));
      await handle.engine.use(Actor._plugin);
      const id = Actor._plugin.spawn();
      expect(handle.engine.getComponent(id, Hp)?.hp).toBe(500);
    } finally {
      await handle.dispose();
    }
  });

  it("a diamond of two derived prefabs keeps the override and expands the base once", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 16 });
    try {
      const Actor = defineActor("prefab-order-diamond", definePrefab([Boss, Mover]), () => ({}));
      await handle.engine.use(Actor._plugin);
      const id = Actor._plugin.spawn();
      expect(handle.engine.getComponent(id, Hp)?.hp).toBe(500);
      expect(handle.engine.getComponent(id, Pos)).toEqual({ x: 9, y: 1 });
    } finally {
      await handle.dispose();
    }
  });

  it("two engines spawn the same diamond prefab with the same rows", async () => {
    const first = await createRealEngine({ variant: "light", maxEntities: 16 });
    try {
      const second = await createRealEngine({ variant: "light", maxEntities: 16 });
      try {
        const Actor = defineActor(
          "prefab-order-two-engines",
          definePrefab([Boss, Mover]),
          () => ({}),
        );
        await first.engine.use(Actor._plugin);
        await second.engine.use(Actor._plugin);
        const a = first.engine.run(() => Actor._plugin.spawn());
        const b = second.engine.run(() => Actor._plugin.spawn());
        const rows = (engine: typeof first.engine, id: typeof a) => ({
          hp: engine.getComponent(id, Hp)?.hp,
          pos: engine.getComponent(id, Pos),
        });
        expect(rows(first.engine, a)).toEqual({ hp: 500, pos: { x: 9, y: 1 } });
        expect(rows(second.engine, b)).toEqual(rows(first.engine, a));
      } finally {
        await second.dispose();
      }
    } finally {
      await first.dispose();
    }
  });
});
