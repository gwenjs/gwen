import { describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";
import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/engine-types";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onRelease,
  onStart,
  useActor,
  useActorPool,
  useChildren,
  useEntityId,
} from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { useQuery } from "../../src/system/index";
import { createRealEngine } from "./harness.js";
const Body = defineComponent({
  name: "PooledChildTeardownBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const boom = new Error("boom");
function attempt(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    return error;
  }
}
function sorted(ids: readonly EntityId[]): EntityId[] {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
async function withEngine(
  body: (engine: GwenEngine, entries: GwenLogEntry[]) => Promise<void>,
): Promise<void> {
  const entries: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
  });
  try {
    await body(handle.engine, entries);
  } finally {
    await handle.dispose();
  }
}
function place(entityId: EntityId) {
  return { entityId, api: undefined, moveTo: () => {}, despawn: () => {} };
}
async function ownerKit(engine: GwenEngine) {
  const handles = new Map<EntityId, ChildrenHandle>();
  const Owner = defineActor(prefab, () => {
    handles.set(useEntityId(), useChildren());
    return {};
  });
  await engine.use(Owner._plugin);
  return {
    Owner,
    spawn: (): EntityId => engine.run(() => Owner._plugin.spawn()),
    adopt(owner: EntityId, entityId: EntityId): void {
      const handle = handles.get(owner);
      if (!handle) throw new Error("the owner has no children handle");
      handle.adopt(place(entityId));
    },
  };
}
async function childPoolOf(engine: GwenEngine, log: string[], size: number) {
  const mode: { failFor: EntityId | null } = { failFor: null };
  const Child = defineActor(prefab, () => {
    const self = useEntityId();
    onRelease(() => {
      log.push(`release ${self}`);
      if (mode.failFor === self) throw boom;
    });
    onDestroy(() => log.push(`destroy ${self}`));
    return {};
  });
  await engine.use(Child._plugin);
  const definition = defineActorPool(Child, { size });
  await engine.use(definition.plugin);
  const pool = engine.run(() => useActorPool(definition));
  return { pool, mode, plugin: definition.plugin };
}
function giveChildren(
  engine: GwenEngine,
  kit: Awaited<ReturnType<typeof ownerKit>>,
  pool: Awaited<ReturnType<typeof childPoolOf>>["pool"],
  owner: EntityId,
  count: number,
): EntityId[] {
  const ids: EntityId[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = engine.run(() => pool.acquire());
    kit.adopt(owner, id);
    ids.push(id);
  }
  return ids;
}
describe("a pooled child whose parent is despawned", () => {
  it("parks its slot, and despawns a pending child acquired in an open chunk loop", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const kit = await ownerKit(engine);
      const { pool } = await childPoolOf(engine, log, 2);
      const owner = kit.spawn();
      const children = giveChildren(engine, kit, pool, owner, 2);
      engine.run(() => kit.Owner._plugin.despawn(owner));
      const fresh = await childPoolOf(engine, log, 1);
      const loopOwner = kit.spawn();
      let pending: EntityId | undefined;
      for (const _chunk of engine.run(() => useQuery([Body]))) {
        const id = engine.run(() => fresh.pool.acquire());
        pending = id;
        kit.adopt(loopOwner, id);
        engine.run(() => kit.Owner._plugin.despawn(loopOwner));
        break;
      }
      expect([
        pool.stats().active,
        pool.stats().available,
        children.map((id) => engine.isAlive(id)),
        fresh.pool.stats().active,
        fresh.pool.stats().available,
        engine.isAlive(pending ?? loopOwner),
      ]).toEqual([0, 2, [true, true], 0, 0, false]);
    }));
  it("is acquired again with the same entity, and a second parent can adopt it without a transfer warning", () =>
    withEngine(async (engine, entries) => {
      const log: string[] = [];
      const kit = await ownerKit(engine);
      const { pool } = await childPoolOf(engine, log, 2);
      const first = kit.spawn();
      const children = giveChildren(engine, kit, pool, first, 2);
      engine.run(() => kit.Owner._plugin.despawn(first));
      const second = kit.spawn();
      const tries = [0, 1].map(() => attempt(() => engine.run(() => pool.acquire())));
      const again = tries.filter((value): value is EntityId => typeof value === "bigint");
      for (const id of again) kit.adopt(second, id);
      const transfers = entries.filter((entry) => entry.message.includes("ownership transferred"));
      expect([again.length, sorted(again), pool.stats().active, transfers.length]).toEqual([
        2,
        sorted(children),
        2,
        0,
      ]);
    }));
  it("runs onRelease and fires pool:release, not onDestroy", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const kit = await ownerKit(engine);
      const { pool } = await childPoolOf(engine, log, 2);
      pool.hooks.hook("pool:release", ({ id }) => {
        log.push(`pool:release ${id}`);
      });
      const owner = kit.spawn();
      const [a, b] = giveChildren(engine, kit, pool, owner, 2);
      engine.run(() => kit.Owner._plugin.despawn(owner));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(log).toEqual([
        `release ${a}`,
        `pool:release ${a}`,
        `release ${b}`,
        `pool:release ${b}`,
      ]);
    }));
  it("is released when the parent goes through despawnAll", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const kit = await ownerKit(engine);
      const { pool } = await childPoolOf(engine, log, 2);
      const owner = kit.spawn();
      giveChildren(engine, kit, pool, owner, 2);
      engine.run(() => useActor(kit.Owner)).despawnAll();
      expect([pool.stats().active, pool.stats().available]).toEqual([0, 2]);
    }));
  it("leaves the children of another parent and of another pool alone", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const kit = await ownerKit(engine);
      const left = await childPoolOf(engine, log, 2);
      const right = await childPoolOf(engine, log, 2);
      const a = kit.spawn();
      const b = kit.spawn();
      const [aChild] = giveChildren(engine, kit, left.pool, a, 1);
      const [bChild] = giveChildren(engine, kit, right.pool, b, 1);
      engine.run(() => kit.Owner._plugin.despawn(a));
      expect([
        [left.pool.stats().active, left.pool.stats().available],
        [right.pool.stats().active, right.pool.stats().available],
        engine.isAlive(bChild ?? a),
        engine.isAlive(aChild ?? b),
      ]).toEqual([[0, 1], [1, 0], true, true]);
    }));
  it("still despawns the other children and the parent when one onRelease throws, then rethrows that error", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const kit = await ownerKit(engine);
      const { pool, mode } = await childPoolOf(engine, log, 2);
      const owner = kit.spawn();
      const [first, second] = giveChildren(engine, kit, pool, owner, 2);
      mode.failFor = first ?? null;
      const outcome = attempt(() => engine.run(() => kit.Owner._plugin.despawn(owner)));
      expect([
        outcome,
        engine.isAlive(owner),
        log.includes(`release ${second}`),
        pool.stats().active,
        pool.stats().available,
      ]).toEqual([boom, false, true, 0, 2]);
    }));
  it("does not resurrect a destroyed pool, releases a live one, and despawns after unuse", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const kit = await ownerKit(engine);
      const gone = await childPoolOf(engine, log, 2);
      const live = await childPoolOf(engine, log, 2);
      const owner = kit.spawn();
      const [goneChild] = giveChildren(engine, kit, gone.pool, owner, 1);
      giveChildren(engine, kit, live.pool, owner, 1);
      gone.pool.destroyAll();
      engine.run(() => kit.Owner._plugin.despawn(owner));
      expect([
        engine.isAlive(goneChild ?? owner),
        [gone.pool.stats().active, gone.pool.stats().available],
        [live.pool.stats().active, live.pool.stats().available],
      ]).toEqual([false, [0, 0], [0, 1]]);
      const removed = await childPoolOf(engine, log, 1);
      const parent = kit.spawn();
      const [orphan] = giveChildren(engine, kit, removed.pool, parent, 1);
      await engine.unuse(removed.plugin.name);
      engine.run(() => kit.Owner._plugin.despawn(parent));
      expect([engine.isAlive(orphan ?? parent), log.at(-1)]).toEqual([false, `destroy ${orphan}`]);
    }));
  it("lets a pool destroyAll despawn a pooled parent that owns children of the same pool", () =>
    withEngine(async (engine) => {
      const handles = new Map<EntityId, ChildrenHandle>();
      const Node = defineActor(prefab, () => {
        handles.set(useEntityId(), useChildren());
        return {};
      });
      await engine.use(Node._plugin);
      const kit = await ownerKit(engine);
      const definition = defineActorPool(Node, { size: 4 });
      await engine.use(definition.plugin);
      const pool = engine.run(() => useActorPool(definition));
      const parent = engine.run(() => pool.acquire());
      const grandchild = engine.run(() => pool.acquire());
      handles.get(parent)?.adopt(place(grandchild));
      const owner = kit.spawn();
      const [released] = giveChildren(engine, kit, pool, owner, 1);
      engine.run(() => kit.Owner._plugin.despawn(owner));
      const afterRelease = [pool.stats().active, pool.stats().available];
      pool.destroyAll();
      expect([
        afterRelease,
        [pool.stats().active, pool.stats().available],
        [parent, grandchild, released].map((id) => engine.isAlive(id ?? owner)),
      ]).toEqual([
        [2, 1],
        [0, 0],
        [false, false, false],
      ]);
    }));
  it("stays active after the frame when a queued release is cleared by the parent despawn", () =>
    withEngine(async (engine) => {
      const kit = await ownerKit(engine);
      const { pool } = await childPoolOf(engine, [], 2);
      const owner = kit.spawn();
      const [child] = giveChildren(engine, kit, pool, owner, 1);
      if (child === undefined) throw new Error("missing child");
      engine.run(() => pool.release(child));
      engine.run(() => kit.Owner._plugin.despawn(owner));
      const again = engine.run(() => pool.acquire());
      await engine.advance(1 / 60);
      expect([again === child, pool.stats().active, pool.stats().available]).toEqual([true, 1, 0]);
    }));
  it("releases a pooled child when the parent factory throws after adopt", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const { pool } = await childPoolOf(engine, log, 1);
      const child = engine.run(() => pool.acquire());
      const Parent = defineActor(prefab, () => {
        useChildren().adopt(place(child));
        throw boom;
      });
      await engine.use(Parent._plugin);
      const outcome = attempt(() => engine.run(() => Parent._plugin.spawn()));
      expect(outcome).toBe(boom);
      expect(log).toEqual([`release ${child}`]);
      expect([pool.stats().active, pool.stats().available, engine.isAlive(child)]).toEqual([
        0,
        1,
        true,
      ]);
    }));
  it.runIf(__GWEN_DEV__)("hotReplaceActor releases a pooled child and does not run onDestroy", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const { pool } = await childPoolOf(engine, log, 1);
      const child = engine.run(() => pool.acquire());
      const make = (tag: string) =>
        defineActor("HotPooledParent", prefab, () => {
          const children = useChildren();
          onStart(() => {
            if (tag === "old") children.adopt(place(child));
          });
        });
      const Parent = make("old");
      await engine.use(Parent._plugin);
      engine.run(() => Parent._plugin.spawn());
      await hotReplaceActor(Parent, make("new"));
      expect(log).toEqual([`release ${child}`]);
      expect([pool.stats().active, pool.stats().available, engine.isAlive(child)]).toEqual([
        0,
        1,
        true,
      ]);
    }),
  );
});
