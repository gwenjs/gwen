import { describe, expect, it } from "vitest";

import { defineComponent, Types, type EntityId } from "../../src/index.js";
import { defineActor, definePrefab, useActor, usePrefab } from "../../src/actor/index.js";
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

/** `composed()` with an `init` that writes `Pos.x` from the props. */
function placedComposed() {
  return definePrefab([composed()], {
    init: (p: { x: number }, set) => set(Pos, { x: p.x }),
  });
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
      const at = (def: typeof Pos | typeof Hp) =>
        readAfter(
          () => Actor._plugin.spawn(),
          (id) => engine.getComponent(id, def),
        );
      expect(at(Pos)).toEqual({ x: 2, y: 3 });
      expect(at(Hp)).toEqual({ hp: 9 });
    });
  });

  it("usePrefab merges overrides into merged slots", async () => {
    await withLight(async (handle) => {
      const { engine } = handle;
      const prefab = placedComposed();
      const spawn = () => engine.run(() => usePrefab(prefab).spawn({ x: 8 }));
      expect(readAfter(spawn, (id) => engine.getComponent(id, Pos))).toEqual({ x: 8, y: 3 });
      expect(readAfter(spawn, (id) => engine.getComponent(id, Hp))).toEqual({ hp: 9 });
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
      const prefab = placedComposed();
      const read = (side: RealEngineHandle, x: number) =>
        readAfter(
          () => side.engine.run(() => usePrefab(prefab).spawn({ x })),
          (id) => side.engine.getComponent(id, Pos),
        );
      expect(read(left, 1)).toEqual({ x: 1, y: 3 });
      expect(read(right, 5)).toEqual({ x: 5, y: 3 });
    } finally {
      await left.dispose();
      await right.dispose();
    }
  });

  it("two engines spawn one composed prefab with base init and own props", async () => {
    const left = await createRealEngine({ variant: "light", maxEntities: 16 });
    const right = await createRealEngine({ variant: "light", maxEntities: 16 });
    try {
      const base = definePrefab([composed()], {
        init: (p: { x: number }, set) => set(Pos, { x: p.x }),
      });
      const prefab = definePrefab([base], {
        init: (p: { x: number; hp: number }, set) => set(Hp, { hp: p.hp }),
      });
      const Actor = defineActor("compose-two-engines", prefab, () => {});
      await left.engine.use(Actor._plugin);
      await right.engine.use(Actor._plugin);
      const read = (side: RealEngineHandle, props: { x: number; hp: number }) => {
        const id = side.engine.run(() => useActor(Actor).spawn(props));
        return [side.engine.getComponent(id, Pos), side.engine.getComponent(id, Hp)];
      };
      expect([read(left, { x: 1, hp: 4 }), read(right, { x: 5, hp: 6 })]).toEqual([
        [{ x: 1, y: 3 }, { hp: 4 }],
        [{ x: 5, y: 3 }, { hp: 6 }],
      ]);
    } finally {
      await left.dispose();
      await right.dispose();
    }
  });
});
