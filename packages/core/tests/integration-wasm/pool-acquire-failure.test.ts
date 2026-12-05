/** On real wasm, a pool first acquire inside a chunk loop fires `pool:acquire` once its factory ran. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { GwenEngine } from "../../src/engine/engine-types";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
} from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine } from "./harness.js";

const Marker = defineComponent({
  name: "PoolAcquireFailureMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Body = defineComponent({
  name: "PoolAcquireFailureBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

const boom = new Error("boom");

/** What the factory does: `fail` makes it log `factory`, then throw `boom`. */
interface Mode {
  fail: boolean;
}

/** Install an actor and a pool of `size` on `engine`; log the factory and the pool hooks. */
async function poolOf(engine: GwenEngine, log: string[], mode: Mode, size: number) {
  const Actor = defineActor(prefab, () => {
    log.push("factory");
    if (mode.fail) throw boom;
    return {};
  });
  await engine.use(Actor._plugin);
  const Pool = defineActorPool(Actor, { size });
  await engine.use(Pool.plugin);
  const pool = engine.run(() => useActorPool(Pool));
  pool.hooks.hook("pool:acquire", () => {
    log.push("pool:acquire");
  });
  pool.hooks.hook("pool:release", () => {
    log.push("pool:release");
  });
  return { Actor, pool };
}

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** Open one chunk loop on `engine`, run `body` in it, and return what the loop end threw. */
function inOpenLoop(engine: GwenEngine, body: () => void): unknown {
  engine.addComponent(engine.createEntity(), Marker, { x: 0 });
  const query = engine.run(() => useQuery([Marker]));
  return thrownBy(() => {
    for (const _chunk of query) {
      body();
      break;
    }
  });
}

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(body: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

function entities(engine: GwenEngine): number {
  return engine.getStats().entityCount;
}

describe("a pool first acquire", () => {
  it("a pool first acquire that fails inside a chunk loop fires no pool:acquire and does not count the acquire", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const { pool } = await poolOf(engine, log, { fail: true }, 2);
      const before = entities(engine);
      const outside = thrownBy(() => engine.run(() => pool.acquire()));
      expect(outside).toBe(boom);
      const { active, acquireCount } = pool.stats();
      expect([entities(engine) - before, active, acquireCount]).toEqual([0, 0, 0]);

      log.length = 0;
      const leave = inOpenLoop(engine, () => {
        engine.run(() => pool.acquire());
      });
      expect(leave).toBe(boom);
      expect([log, pool.stats().active, pool.stats().acquireCount]).toEqual([["factory"], 0, 0]);
    }));

  it("a slot freed by a failed first acquire serves the next acquire and counts once", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const mode = { fail: true };
      const { Actor, pool } = await poolOf(engine, log, mode, 1);
      const leave = inOpenLoop(engine, () => {
        engine.run(() => pool.acquire());
      });
      expect(leave).toBe(boom);

      mode.fail = false;
      const id = engine.run(() => pool.acquire());
      const count = engine.run(() => useActor(Actor).count());
      const { active, acquireCount } = pool.stats();
      expect([engine.isAlive(id), active, count, acquireCount]).toEqual([true, 1, 1, 1]);
      expect(log).toEqual(["factory", "factory", "pool:acquire"]);
    }));

  it("a pool first acquire that succeeds inside a chunk loop fires pool:acquire after the factory ran, and at once for a reused slot", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const { pool } = await poolOf(engine, log, { fail: false }, 1);
      let first: ReturnType<typeof pool.acquire> | undefined;
      let inside: string[] = [];
      const leave = inOpenLoop(engine, () => {
        first = engine.run(() => pool.acquire());
        inside = [...log];
      });
      const afterLoop = [...log];
      expect([leave, first === undefined]).toEqual([undefined, false]);

      if (first !== undefined) pool.release(first);
      await engine.advance(1 / 60);
      log.length = 0;
      let reused: ReturnType<typeof pool.acquire> | undefined;
      let insideReuse: string[] = [];
      const leaveReuse = inOpenLoop(engine, () => {
        reused = engine.run(() => pool.acquire());
        insideReuse = [...log];
      });
      expect([leaveReuse, reused === first]).toEqual([undefined, true]);
      expect([inside, afterLoop, insideReuse]).toEqual([
        [],
        ["factory", "pool:acquire"],
        ["pool:acquire"],
      ]);
    }));

  it("two first acquires in one chunk loop settle apart: only the one whose factory ran fires pool:acquire and counts", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      let calls = 0;
      // The first factory call throws, the second one returns.
      const mode: Mode = {
        get fail() {
          calls += 1;
          return calls === 1;
        },
      };
      const { pool } = await poolOf(engine, log, mode, 2);
      const fired: unknown[] = [];
      pool.hooks.hook("pool:acquire", ({ id }) => {
        fired.push(id);
      });
      const ids: unknown[] = [];
      let inside: string[] = [];
      const leave = inOpenLoop(engine, () => {
        ids.push(engine.run(() => pool.acquire()));
        ids.push(engine.run(() => pool.acquire()));
        inside = [...log];
      });
      expect(leave).toBe(boom);
      const { active, acquireCount } = pool.stats();
      expect([inside, log, active, acquireCount, fired]).toEqual([
        [],
        ["factory", "factory", "pool:acquire"],
        1,
        1,
        [ids[1]],
      ]);
    }));
});
