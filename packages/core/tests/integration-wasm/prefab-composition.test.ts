import { describe, expect, it } from "vitest";

import { defineComponent, Types, type EntityId } from "../../src/index.js";
import { defineActor, definePrefab, usePrefab } from "../../src/actor/index.js";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool.js";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const Pos = defineComponent({
  name: "ComposePos",
  schema: { x: Types.f32, y: Types.f32 },
});

const Hp = defineComponent({
  name: "ComposeHp",
  schema: { hp: Types.f32 },
});

function composed() {
  const base = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);
  return definePrefab([
    { def: Pos, defaults: { x: 2, y: 3 } },
    base,
    { def: Hp, defaults: { hp: 9 } },
  ]);
}

async function withLight(run: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32 });
  try {
    await run(handle);
  } finally {
    await handle.dispose();
  }
}

function readAfter(run: () => EntityId, read: (id: EntityId) => unknown): unknown {
  try {
    return read(run());
  } catch {
    return undefined;
  }
}

describe("composed prefab on a real engine", () => {
  it("spawn uses the merged slots", async () => {
    await withLight(async (handle) => {
      const { engine } = handle;
      const prefab = composed();
      const Actor = defineActor("compose-spawn", prefab, () => {});
      await engine.use(Actor._plugin);
      expect(
        readAfter(
          () => Actor._plugin.spawn(),
          (id) => engine.getComponent(id, Pos),
        ),
      ).toEqual({
        x: 2,
        y: 3,
      });
      expect(
        readAfter(
          () => Actor._plugin.spawn(),
          (id) => engine.getComponent(id, Hp),
        ),
      ).toEqual({
        hp: 9,
      });
    });
  });

  it("usePrefab merges overrides into merged slots", async () => {
    await withLight(async (handle) => {
      const { engine } = handle;
      const prefab = composed();
      expect(
        readAfter(
          () => engine.run(() => usePrefab(prefab).spawn({ x: 8 })),
          (id) => engine.getComponent(id, Pos),
        ),
      ).toEqual({ x: 8, y: 3 });
      expect(
        readAfter(
          () => engine.run(() => usePrefab(prefab).spawn({ x: 8 })),
          (id) => engine.getComponent(id, Hp),
        ),
      ).toEqual({ hp: 9 });
    });
  });

  it("a pooled actor gets merged defaults", async () => {
    await withLight(async (handle) => {
      const { engine } = handle;
      const prefab = composed();
      const Actor = defineActor("compose-pool", prefab, () => {});
      await engine.use(Actor._plugin);
      const poolDef = defineActorPool(Actor, { size: 1 });
      await engine.use(poolDef.plugin);
      const pool = engine.run(() => useActorPool(poolDef));
      let id: EntityId | undefined;
      let hp: unknown;
      try {
        id = pool.acquire();
        hp = engine.getComponent(id, Hp);
      } catch {
        hp = undefined;
      }
      expect(hp).toEqual({ hp: 9 });
      if (id === undefined) throw new Error("missing pooled actor");
      engine.addComponent(id, Hp, { hp: 0 });
      pool.release(id);
      await handle.advance(1, 1 / 60);
      expect(pool.acquire()).toBe(id);
      expect(engine.getComponent(id, Hp)).toEqual({ hp: 9 });
    });
  });

  it("two engines spawn one composed prefab", async () => {
    const left = await createRealEngine({ variant: "light", maxEntities: 16 });
    const right = await createRealEngine({ variant: "light", maxEntities: 16 });
    try {
      const prefab = composed();
      expect(
        readAfter(
          () => left.engine.run(() => usePrefab(prefab).spawn({ x: 1 })),
          (id) => left.engine.getComponent(id, Pos),
        ),
      ).toEqual({ x: 1, y: 3 });
      expect(
        readAfter(
          () => right.engine.run(() => usePrefab(prefab).spawn({ x: 5 })),
          (id) => right.engine.getComponent(id, Pos),
        ),
      ).toEqual({ x: 5, y: 3 });
    } finally {
      await left.dispose();
      await right.dispose();
    }
  });

  it("the hook runs once per spawn, merged map", async () => {
    await withLight(async (handle) => {
      const { engine } = handle;
      const base = definePrefab([{ def: Hp, defaults: { hp: 1 } }], {
        extensions: { label: "from-base" },
      });
      const prefab = definePrefab([base], { extensions: { mark: "own" } });
      const seen: unknown[] = [];
      engine.hooks.hook("prefab:instantiate", (_id, extensions) => {
        seen.push(extensions);
      });
      try {
        engine.run(() => {
          usePrefab(prefab).spawn();
          usePrefab(prefab).spawn();
        });
      } catch {
        // The unmerged prefab throws before the hook. The length assertion is the failure.
      }
      expect(seen).toHaveLength(2);
      expect(seen[0]).toEqual({ label: "from-base", mark: "own" });
      expect(seen[1]).toBe(seen[0]);
    });
  });
});
