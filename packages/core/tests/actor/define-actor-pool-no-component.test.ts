import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";
import { defineActor, definePrefab } from "../../src/actor/index";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import type { ActorPool, ActorPoolDefinition } from "../../src/actor/runtime/pool/types";
import type { ActorDefinition } from "../../src/actor/runtime/types";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { createEngine } from "../../src/node";
import { defineComponent, Types } from "../../src/schema";
import type { GwenEngine } from "../../src/engine/engine-types";

const Tag = defineComponent({
  name: "PoolNoComponentTag",
  schema: { value: Types.u32 },
});

describe("defineActorPool — an actor with no component", () => {
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  /** A real engine whose logger delivers every entry into `entries`. */
  async function engineWithLog(): Promise<{ engine: GwenEngine; entries: GwenLogEntry[] }> {
    const entries: GwenLogEntry[] = [];
    const engine = await createEngine({
      maxEntities: 32,
      logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
    });
    engines.push(engine);
    return { engine, entries };
  }

  function poolDefinition(withRow: boolean, size = 2) {
    const prefab = withRow
      ? definePrefab([{ def: Tag, defaults: { value: 1 } }])
      : definePrefab([]);
    return { Actor: defineActor(prefab, () => {}), size };
  }

  async function install<Props, PublicAPI>(
    engine: GwenEngine,
    Actor: ActorDefinition<Props, PublicAPI>,
    definition: ActorPoolDefinition<Props, PublicAPI>,
  ): Promise<ActorPool<Props, PublicAPI>> {
    await engine.use(Actor._plugin);
    await engine.use(definition.plugin);
    return engine.run(() => useActorPool(definition));
  }

  function poolEntries(entries: GwenLogEntry[], actorName: string): GwenLogEntry[] {
    return entries.filter((entry) => entry.tag === `pool:${actorName}`);
  }

  it.runIf(__GWEN_DEV__)(
    "a pool warns once with CORE:ACTOR_POOL_NO_COMPONENT when it releases an actor that has no component",
    async () => {
      const { engine, entries } = await engineWithLog();
      const { Actor, size } = poolDefinition(false);
      const definition = defineActorPool(Actor, { size });
      const pool = await install(engine, Actor, definition);

      const id = pool.acquire();
      pool.release(id);
      await engine.advance(0.016);

      const logged = poolEntries(entries, definition.actorName);
      expect(logged).toHaveLength(1);
      const [entry] = logged;
      expect(entry?.level).toBe("warn");
      expect(entry?.payload).toEqual({ actorName: definition.actorName, entityId: id });
      expect(entry?.message).toContain("[CORE:ACTOR_POOL_NO_COMPONENT]");
      expect(entry?.message).toContain("cannot mark it dormant");
      expect(entry?.message).toContain(`Pool "${definition.actorName}" released entity ${id}`);
      expect(pool.stats().available).toBe(1);

      const again = pool.acquire();
      pool.release(again);
      await engine.advance(0.016);
      expect(poolEntries(entries, definition.actorName)).toHaveLength(1);
      expect(pool.stats().available).toBe(1);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a pool whose actors have a component row, and an actor destroyed before its release is flushed, log nothing",
    async () => {
      const { engine, entries } = await engineWithLog();
      const withRow = poolDefinition(true);
      const rowDefinition = defineActorPool(withRow.Actor, { size: withRow.size });
      const rowPool = await install(engine, withRow.Actor, rowDefinition);
      const bare = poolDefinition(false);
      const bareDefinition = defineActorPool(bare.Actor, { size: bare.size });
      const barePool = await install(engine, bare.Actor, bareDefinition);

      const rowId = rowPool.acquire();
      rowPool.release(rowId);
      const doomed = barePool.acquire();
      barePool.release(doomed);
      expect(engine.destroyEntity(doomed)).toBe(true);
      await engine.advance(0.016);
      expect(poolEntries(entries, rowDefinition.actorName)).toEqual([]);
      expect(poolEntries(entries, bareDefinition.actorName)).toEqual([]);

      const live = barePool.acquire();
      barePool.release(live);
      await engine.advance(0.016);
      expect(poolEntries(entries, bareDefinition.actorName)).toHaveLength(1);
      expect(poolEntries(entries, rowDefinition.actorName)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)("two engines warn each for their own pool", async () => {
    const a = await engineWithLog();
    const b = await engineWithLog();
    const bareA = poolDefinition(false);
    const bareB = poolDefinition(false);
    const definitionA = defineActorPool(bareA.Actor, { size: bareA.size });
    const definitionB = defineActorPool(bareB.Actor, { size: bareB.size });
    const poolA = await install(a.engine, bareA.Actor, definitionA);
    const poolB = await install(b.engine, bareB.Actor, definitionB);

    const idA = poolA.acquire();
    const idB = poolB.acquire();
    poolA.release(idA);
    poolB.release(idB);
    await a.engine.advance(0.016);
    await b.engine.advance(0.016);

    const loggedA = poolEntries(a.entries, definitionA.actorName);
    const loggedB = poolEntries(b.entries, definitionB.actorName);
    expect(loggedA).toHaveLength(1);
    expect(loggedB).toHaveLength(1);
    expect(idA).toBe(idB);
    expect(loggedA[0]?.payload).toEqual({ actorName: definitionA.actorName, entityId: idA });
    expect(loggedB[0]?.payload).toEqual({ actorName: definitionB.actorName, entityId: idB });
  });

  it.runIf(__GWEN_DEV__)(
    "a pool definition used again in a new engine warns again at its first release",
    async () => {
      const { Actor, size } = poolDefinition(false);
      const definition = defineActorPool(Actor, { size });

      const first = await engineWithLog();
      const firstPool = await install(first.engine, Actor, definition);
      const firstId = firstPool.acquire();
      firstPool.release(firstId);
      await first.engine.advance(0.016);
      expect(poolEntries(first.entries, definition.actorName)).toHaveLength(1);
      await first.engine.stop();

      const second = await engineWithLog();
      const secondPool = await install(second.engine, Actor, definition);
      const secondId = secondPool.acquire();
      secondPool.release(secondId);
      await second.engine.advance(0.016);
      expect(poolEntries(second.entries, definition.actorName)).toHaveLength(1);
      expect(poolEntries(first.entries, definition.actorName)).toHaveLength(1);
    },
  );
});
