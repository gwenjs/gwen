/**
 * @file An unscoped pool belongs to the last scope that asked for it: that scope's disposal destroys it.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { IGwenScope } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "@gwenjs/core/actor";
import type { ActorPool, PoolOptions } from "@gwenjs/core/actor";
import { defineSystem } from "@gwenjs/core/system";
import { getCurrentScope } from "@gwenjs/kit";
import { stubValue } from "../helpers/stub-component";

type Engine = Awaited<ReturnType<typeof createEngine>>;

const Hp = stubValue("UseActorPoolOwnershipHp");
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

const engines: Engine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

async function openEngine(): Promise<Engine> {
  const engine = await createEngine({ maxEntities: 64 });
  engines.push(engine);
  return engine;
}

/** Install a pool of 4 on `engine`. */
async function installPool(engine: Engine, options: Omit<PoolOptions, "size"> = {}) {
  const Thing = defineActor(Prefab, () => {});
  const definition = defineActorPool(Thing, { ...options, size: 4 });
  await engine.use(Thing._plugin);
  await engine.use(definition.plugin);
  return definition;
}

/** A system scope whose factory asks for the pool of `definition`. */
async function asker(
  engine: Engine,
  name: string,
  definition: Parameters<typeof useActorPool<void, void>>[0],
): Promise<{ scope: IGwenScope; pool: ActorPool<void, void> }> {
  let scope: IGwenScope | null = null;
  let pool: ActorPool<void, void> | null = null;
  await engine.use(
    defineSystem(name, () => {
      scope = getCurrentScope();
      pool = useActorPool(definition);
    })(),
  );
  if (scope === null || pool === null) throw new Error("the system factory did not run");
  return { scope, pool };
}

describe("useActorPool ownership", () => {
  it("a pool asked by two scopes is one object owned by the last asker", async () => {
    const engine = await openEngine();
    const definition = await installPool(engine);
    const first = await asker(engine, "pool-owner-first", definition);
    const second = await asker(engine, "pool-owner-second", definition);
    engine.run(() => {
      first.pool.acquire();
      first.pool.acquire();
    });

    first.scope.dispose();
    const afterFirst = second.pool.stats().active;
    second.scope.dispose();

    expect([first.pool === second.pool, afterFirst, second.pool.stats().active]).toEqual([
      true,
      2,
      0,
    ]);
  });

  it("disposing the asking scope destroys an unscoped pool and keeps a global one", async () => {
    const engine = await openEngine();
    const unscoped = await installPool(engine);
    const global = await installPool(engine, { scope: "global" });
    const unscopedAsker = await asker(engine, "pool-owner-unscoped", unscoped);
    const globalAsker = await asker(engine, "pool-owner-global", global);
    engine.run(() => {
      unscopedAsker.pool.acquire();
      unscopedAsker.pool.acquire();
      globalAsker.pool.acquire();
      globalAsker.pool.acquire();
    });

    unscopedAsker.scope.dispose();
    globalAsker.scope.dispose();

    expect([unscopedAsker.pool.stats().active, globalAsker.pool.stats().active]).toEqual([0, 2]);
  });

  it("disposing a scope on one engine destroys its pool and leaves the pool of the other engine alive", async () => {
    const engineA = await openEngine();
    const engineB = await openEngine();
    const definitionA = await installPool(engineA);
    const definitionB = await installPool(engineB);
    const askerA = await asker(engineA, "pool-owner-engine-a", definitionA);
    const askerB = await asker(engineB, "pool-owner-engine-b", definitionB);
    engineA.run(() => {
      askerA.pool.acquire();
      askerA.pool.acquire();
    });
    engineB.run(() => {
      askerB.pool.acquire();
      askerB.pool.acquire();
    });

    askerA.scope.dispose();

    expect([askerA.pool.stats().active, askerB.pool.stats().active]).toEqual([0, 2]);
  });
});
