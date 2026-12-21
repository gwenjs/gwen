/**
 * One pool definition installed on several engines gets one pool runtime per engine.
 * Real WASM, two engines at a time, every handle disposed in `afterEach`.
 */
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";
import type { EntityId } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Shot = defineComponent({
  name: "PoolTwoEnginesShot",
  schema: { damage: Types.f32, speed: Types.f32 },
  defaults: { damage: 1, speed: 1 },
});

const ENGINE = { variant: "light", maxEntities: 64 } as const;

/** Two real engines, both disposed when the body ends or throws. */
async function withTwoEngines(
  body: (a: RealEngineHandle, b: RealEngineHandle) => Promise<void>,
): Promise<void> {
  const a = await createRealEngine(ENGINE);
  try {
    const b = await createRealEngine(ENGINE);
    try {
      await body(a, b);
    } finally {
      await b.dispose();
    }
  } finally {
    await a.dispose();
  }
}

function bulletActor(name: string) {
  return defineActor(name, definePrefab([{ def: Shot, defaults: { speed: 7 } }]), () => ({}));
}

/** Rows a query of Shot sees: a dormant (released) actor is not seen. */
function shots(handle: RealEngineHandle): number {
  const query = handle.engine.run(() => useQuery([Shot]));
  let seen = 0;
  for (const chunk of query) seen += chunk.count;
  return seen;
}

/** The error code a call throws, or `undefined` when it returns. */
function codeOf(call: () => unknown): string | undefined {
  try {
    call();
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
  return undefined;
}

describe("a pool definition shared by two engines", () => {
  it("NEW-1 sequential engines: the second engine's reuse writes the defaults back", async () => {
    const Bullet = bulletActor("pool-two-seq");
    const Pool = defineActorPool(Bullet, { size: 1 });

    await withTwoEngines(async (a, b) => {
      // Engine A binds the row writer, then stops (a test suite, or a restart in one JS realm).
      await a.engine.use(Bullet._plugin);
      await a.engine.use(Pool.plugin);
      const poolA = a.engine.run(() => useActorPool(Pool));
      for (let life = 0; life < 2; life += 1) {
        const id = poolA.acquire();
        a.engine.addComponent(id, Shot, { damage: 50, speed: 50 });
        poolA.release(id);
        await a.advance(1, STEP);
      }
      await a.dispose();

      await b.engine.use(Bullet._plugin);
      await b.engine.use(Pool.plugin);
      const poolB = b.engine.run(() => useActorPool(Pool));
      const first = poolB.acquire();
      b.engine.addComponent(first, Shot, { damage: 50, speed: 50 });
      poolB.release(first);
      await b.advance(1, STEP);

      let thrown: string | undefined;
      let row: unknown;
      try {
        row = b.engine.getComponent(poolB.acquire(), Shot);
      } catch (error) {
        thrown = error instanceof GwenError ? error.code : String(error);
      }
      expect({ thrown, row }).toEqual({ thrown: undefined, row: { damage: 1, speed: 7 } });
    });
  });

  it("NEW-2 concurrent engines: a release in engine A leaves engine B's live bullet visible", async () => {
    const Bullet = bulletActor("pool-two-live");
    const Pool = defineActorPool(Bullet, { size: 2 });

    await withTwoEngines(async (a, b) => {
      await a.engine.use(Bullet._plugin);
      await a.engine.use(Pool.plugin);
      const poolA = a.engine.run(() => useActorPool(Pool));
      await b.engine.use(Bullet._plugin);
      await b.engine.use(Pool.plugin);
      const poolB = b.engine.run(() => useActorPool(Pool));

      // Each engine has one live bullet; both are the first entity of their engine.
      const inB = b.engine.run(() => poolB.acquire());
      const inA = a.engine.run(() => poolA.acquire());
      a.engine.run(() => poolA.release(inA));
      await a.advance(1, STEP);
      await b.advance(1, STEP);

      expect({ sameId: inA === inB, liveShotsInB: shots(b), liveShotsInA: shots(a) }).toEqual({
        sameId: true,
        liveShotsInB: 1,
        liveShotsInA: 0,
      });
    });
  });

  it("no context: zero installed engines throw CORE:ACTOR_PLUGIN_NOT_READY, one resolves, two throw CORE:OUTSIDE_ENGINE_CONTEXT", async () => {
    const Bullet = bulletActor("pool-two-nocontext");
    const Pool = defineActorPool(Bullet, { size: 2 });

    await withTwoEngines(async (a, b) => {
      const zero = codeOf(() => Pool._pool.acquire());

      await a.engine.use(Bullet._plugin);
      await a.engine.use(Pool.plugin);
      let one: EntityId | string | undefined;
      try {
        one = Pool._pool.acquire();
      } catch (error) {
        one = error instanceof GwenError ? error.code : String(error);
      }

      await b.engine.use(Bullet._plugin);
      await b.engine.use(Pool.plugin);
      const two = codeOf(() => Pool._pool.acquire());

      expect({ zero, oneIsId: typeof one === "bigint", two }).toEqual({
        zero: "CORE:ACTOR_PLUGIN_NOT_READY",
        oneIsId: true,
        two: "CORE:OUTSIDE_ENGINE_CONTEXT",
      });
    });
  });

  it("teardown of engine A leaves engine B's stats untouched and a reinstall starts at zero", async () => {
    const Bullet = bulletActor("pool-two-teardown");
    const Pool = defineActorPool(Bullet, { size: 2 });

    await withTwoEngines(async (a, b) => {
      await a.engine.use(Bullet._plugin);
      await a.engine.use(Pool.plugin);
      const poolA = a.engine.run(() => useActorPool(Pool));
      await b.engine.use(Bullet._plugin);
      await b.engine.use(Pool.plugin);
      const poolB = b.engine.run(() => useActorPool(Pool));
      b.engine.run(() => poolB.acquire());
      a.engine.run(() => poolA.acquire());
      const before = poolB.stats();

      await a.engine.unuse(Pool.plugin.name);
      const afterTeardown = poolB.stats();

      await a.engine.use(Pool.plugin);
      const reinstalled = a.engine.run(() => useActorPool(Pool));

      expect({
        bBefore: before.active,
        bAfterTeardownOfA: afterTeardown.active,
        aAfterReinstall: reinstalled.stats().active,
        bAfterReinstall: poolB.stats().active,
      }).toEqual({ bBefore: 1, bAfterTeardownOfA: 1, aAfterReinstall: 0, bAfterReinstall: 1 });
    });
  });
});
