/** On real wasm, `destroyEntity` on a pooled actor runs its `despawn` and frees its slot. */
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup, useEngine } from "../../src/index";
import { onUpdate, useQuery } from "../../src/system/index";
import { actorTablesFor } from "../../src/actor/runtime/actor-context";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onDisable,
  onEnable,
  onRelease,
  onReset,
  onStart,
  useActorPool,
  useChildren,
  useEntityId,
} from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import { entityIndex } from "../../src/types/entity";
import { createRealEngine } from "./harness.js";

const STEP = 1 / 60;
const Body = defineComponent({
  name: "DestroyEndsPooledActorBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const boom = new Error("boom");

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(body: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

/** The two ways an actor ends itself. */
const WAYS = ["destroyEntity", "despawn"] as const;

type At = "start" | "reset" | "enable" | "disable" | "release" | "cleanup" | "update";

/**
 * Install a pool of `size`. Its callbacks, events and listeners log into `log`, and `on[at]` runs
 * after the log of its first callback. `body` adds to the factory.
 */
async function poolOf(engine: GwenEngine, size = 1, body?: () => void) {
  const log: string[] = [];
  const ticks: EntityId[] = [];
  const made = new Set<EntityId>();
  const on: Partial<Record<At, (self: EntityId) => void>> = {};
  const Actor = defineActor(prefab, () => {
    const self = useEntityId();
    const core = useEngine();
    made.add(self);
    const step = (label: string, at?: At) => () => {
      log.push(label);
      if (at) on[at]?.(self);
    };
    onStart(() => on.start?.(self));
    onReset(step("reset", "reset"));
    onReset(step("reset2"));
    onEnable(step("enable", "enable"));
    onEnable(step("enable2"));
    onDisable(step("disable", "disable"));
    onDisable(step("disable2"));
    onRelease(step("release", "release"));
    onRelease(step("release2"));
    onDestroy(() => void log.push(`destroy ${core.isAlive(self)}`));
    onCleanup(() => {
      log.push(`cleanup ${core.isAlive(self)}`);
      on.cleanup?.(self);
    });
    onUpdate(() => {
      ticks.push(self);
      on.update?.(self);
    });
    body?.();
    return {};
  });
  await engine.use(Actor._plugin);
  const Pool = defineActorPool(Actor, { size });
  await engine.use(Pool.plugin);
  const pool = engine.run(() => useActorPool(Pool));
  for (const name of ["actor:enable", "actor:disable"] as const) {
    engine.hooks.hook(name, (id) => void (made.has(id) && log.push(name)));
  }
  pool.hooks.hook("pool:acquire", () => void log.push("pool:acquire"));
  pool.hooks.hook("pool:release", () => void log.push("pool:release"));

  const counts = (): number[] => {
    const { active, available, acquireCount } = pool.stats();
    return [active, available, acquireCount];
  };
  const end = (way: (typeof WAYS)[number]) => (self: EntityId) => {
    if (way === "despawn") Actor._plugin.despawn(self);
    else engine.destroyEntity(self);
  };
  /** One actor acquired, released and flushed, with an empty log. */
  const dormant = async (): Promise<EntityId> => {
    const id = pool.acquire();
    pool.release(id);
    await engine.advance(STEP);
    log.length = 0;
    return id;
  };
  return { Actor, pool, log, ticks, made, on, counts, end, dormant };
}

const sizes = (engine: GwenEngine): number[] => {
  const { actors, instances, owners, poolRelease } = actorTablesFor(engine);
  return [actors.size, instances.size, owners.size, poolRelease.size];
};

/** `"ok"`, the code of the `GwenError` `fn` throws, or what else it throws. */
function outcome(fn: () => unknown): unknown {
  try {
    fn();
    return "ok";
  } catch (error) {
    return error instanceof GwenError ? error.code : error;
  }
}

/** Run `body` once inside an open chunk loop. */
function inLoop(engine: GwenEngine, body: () => void): void {
  const Mark = defineComponent({ name: "DestroyEndsPooledActorLoop", schema: { x: Types.f32 } });
  engine.addComponent(engine.createEntity(), Mark, { x: 0 });
  for (const _chunk of engine.run(() => useQuery([Mark]))) body();
}

const ENDED = ["destroy true", "cleanup true"];
const RELEASING = ["disable", "disable2", "actor:disable", "release"];

describe("destroyEntity on a pooled actor", () => {
  it("active actor", () =>
    withEngine(async (engine) => {
      const kids: ChildrenHandle[] = [];
      const plain: EntityId[] = [];
      const Plain = defineActor(prefab, () => ({}));
      await engine.use(Plain._plugin);
      const child = await poolOf(engine);
      const parent = await poolOf(engine, 1, () => {
        const handle = useChildren();
        kids.push(handle);
        plain.push(handle.add(Plain).entityId);
      });
      const id = parent.pool.acquire();
      const entityId = child.pool.acquire();
      kids[0]?.adopt({ entityId, api: undefined, moveTo: () => {}, despawn: () => {} });
      parent.log.length = 0;
      const destroyed = engine.destroyEntity(id);
      await engine.advance(STEP);
      expect([
        destroyed,
        parent.log,
        engine.isAlive(id),
        plain.map((one) => engine.isAlive(one)),
        child.counts(),
        parent.counts(),
      ]).toEqual([true, ENDED, false, [false], [0, 1, 1], [0, 0, 1]]);
    }));

  it("frees the slot", () =>
    withEngine(async (engine) => {
      const { pool } = await poolOf(engine, 2);
      const [first, second] = [pool.acquire(), pool.acquire()];
      engine.destroyEntity(first);
      const active = pool.stats().active;
      engine.destroyEntity(second);
      const next = [1, 2, 3].map(() => outcome(() => pool.acquire()));
      expect([active, next]).toEqual([1, ["ok", "ok", "CORE:ACTOR_POOL_EXHAUSTED"]]);
    }));

  it("nothing left", () =>
    withEngine(async (engine) => {
      const { Actor, pool, ticks, counts } = await poolOf(engine);
      engine.destroyEntity(pool.acquire());
      await engine.advance(STEP);
      expect([sizes(engine), ticks.length]).toEqual([[0, 0, 0, 0], 0]);
      for (let i = 0; i < 1000; i += 1) engine.destroyEntity(pool.acquire());
      await engine.advance(STEP);
      expect([engine.run(() => Actor._instances.size), ticks.length, counts()]).toEqual([
        0,
        0,
        [0, 0, 1001],
      ]);
    }));

  it("pending release", () =>
    withEngine(async (engine) => {
      const { pool, log, counts } = await poolOf(engine);
      const id = pool.acquire();
      log.length = 0;
      pool.release(id);
      engine.destroyEntity(id);
      await engine.advance(STEP);
      expect([log, counts()]).toEqual([ENDED, [0, 0, 1]]);
    }));

  it("dormant actor", () =>
    withEngine(async (engine) => {
      const { pool, log, dormant } = await poolOf(engine);
      const id = await dormant();
      const destroyed = engine.destroyEntity(id);
      expect([destroyed, log, sizes(engine)]).toEqual([true, ENDED, [0, 0, 0, 0]]);
      log.length = 0;
      const next = pool.acquire();
      expect([next !== id, engine.isAlive(next), log]).toEqual([true, true, ["pool:acquire"]]);
    }));

  it("late call", () =>
    withEngine(async (engine) => {
      const { Actor, pool, log, counts } = await poolOf(engine, 2);
      const dead = pool.acquire();
      engine.destroyEntity(dead);
      const next = pool.acquire();
      log.length = 0;
      pool.release(dead);
      Actor._plugin.despawn(dead);
      await engine.advance(STEP);
      expect([
        log,
        entityIndex(next) === entityIndex(dead),
        engine.isAlive(next),
        counts(),
      ]).toEqual([[], true, true, [1, 0, 2]]);
    }));

  it("update and loop", async () => {
    await withEngine(async (engine) => {
      const { pool, log, ticks, on, counts, end } = await poolOf(engine);
      on.update = end("destroyEntity");
      pool.acquire();
      log.length = 0;
      await engine.advance(STEP);
      await engine.advance(STEP);
      expect([log, ticks.length, counts()]).toEqual([ENDED, 1, [0, 0, 1]]);
    });
    await withEngine(async (engine) => {
      const { pool, log, made, counts } = await poolOf(engine);
      const id = pool.acquire();
      log.length = 0;
      inLoop(engine, () => engine.destroyEntity(id));
      expect([log, counts()]).toEqual([ENDED, [0, 0, 1]]);
      log.length = 0;
      inLoop(engine, () => engine.destroyEntity(pool.acquire()));
      expect([made.size, log, counts(), sizes(engine)]).toEqual([1, [], [0, 0, 1], [0, 0, 0, 0]]);
    });
  });

  it("in onDisable", async () => {
    for (const way of WAYS) {
      await withEngine(async (engine) => {
        const { pool, log, on, counts, end } = await poolOf(engine);
        const id = pool.acquire();
        on.disable = end(way);
        log.length = 0;
        pool.release(id);
        await engine.advance(STEP);
        expect([log, counts()]).toEqual([
          ["disable", ...ENDED],
          [0, 0, 1],
        ]);
      });
    }
  });

  it("in onRelease", async () => {
    for (const way of WAYS) {
      for (const from of ["onRelease", "actor:disable", "child"] as const) {
        await withEngine(async (engine) => {
          const owners: EntityId[] = [];
          const ends: ((self: EntityId) => void)[] = [];
          const Child = defineActor(prefab, () => {
            onDestroy(() => owners.forEach((owner) => ends.forEach((run) => run(owner))));
            return {};
          });
          await engine.use(Child._plugin);
          const { pool, log, on, counts, end } = await poolOf(engine, 1, () => {
            if (from === "child") useChildren().add(Child);
          });
          const id = pool.acquire();
          if (from === "onRelease") on.release = end(way);
          else if (from === "actor:disable") engine.hooks.hook("actor:disable", end(way));
          else {
            owners.push(id);
            ends.push(end(way));
          }
          log.length = 0;
          pool.release(id);
          await engine.advance(STEP);
          const ran = {
            onRelease: RELEASING,
            "actor:disable": RELEASING.slice(0, 3),
            child: [...RELEASING, "release2"],
          };
          expect([log, counts()]).toEqual([
            [...ran[from], ...ENDED],
            [0, 0, 1],
          ]);
        });
      }
    }
  });

  it("in onReset", async () => {
    for (const way of WAYS) {
      await withEngine(async (engine) => {
        const { pool, log, on, counts, end, dormant } = await poolOf(engine);
        const id = await dormant();
        on.reset = end(way);
        const next = pool.acquire();
        expect([next === id, log, counts()]).toEqual([true, ["reset", ...ENDED], [0, 0, 1]]);
        expect(outcome(() => pool.acquire())).toBe("ok");
      });
      await withEngine(async (engine) => {
        const { pool, log, on, counts, end, dormant } = await poolOf(engine);
        await dormant();
        on.reset = end(way);
        inLoop(engine, () => pool.acquire());
        expect([log, counts()]).toEqual([
          ["reset", ...ENDED],
          [0, 0, 1],
        ]);
      });
    }
    for (const looped of [false, true]) {
      await withEngine(async (engine) => {
        const { pool, log, on, counts, end, dormant } = await poolOf(engine);
        await dormant();
        on.reset = (self) => {
          end("destroyEntity")(self);
          throw boom;
        };
        const thrown: unknown[] = [];
        const acquire = () => void thrown.push(outcome(() => pool.acquire()));
        if (looped) inLoop(engine, acquire);
        else acquire();
        expect([thrown, log, counts()]).toEqual([[boom], ["reset", ...ENDED], [0, 0, 1]]);
      });
    }
  });

  it("in onEnable", async () => {
    const reset = ["reset", "reset2", "enable"];
    for (const way of WAYS) {
      for (const from of ["onEnable", "actor:enable"] as const) {
        await withEngine(async (engine) => {
          const { pool, log, on, counts, end, dormant } = await poolOf(engine);
          const id = await dormant();
          if (from === "onEnable") on.enable = end(way);
          else engine.hooks.hook("actor:enable", end(way));
          const next = pool.acquire();
          const ran = from === "onEnable" ? reset : [...reset, "enable2", "actor:enable"];
          expect([next === id, log, counts()]).toEqual([true, [...ran, ...ENDED], [0, 0, 1]]);
        });
      }
      // In the rollback of a reuse that threw, the end stops the next callbacks too.
      for (const from of ["disable", "release"] as const) {
        await withEngine(async (engine) => {
          const { pool, log, on, counts, end, dormant } = await poolOf(engine);
          await dormant();
          on.reset = () => {
            throw boom;
          };
          on[from] = end(way);
          const ran = from === "disable" ? ["disable"] : ["disable", "disable2", "release"];
          expect([outcome(() => pool.acquire()), log, counts()]).toEqual([
            boom,
            ["reset", ...ran, ...ENDED],
            [0, 0, 1],
          ]);
        });
      }
    }
  });

  it("cleanup throws", () =>
    withEngine(async (engine) => {
      const { pool, on, counts } = await poolOf(engine);
      const id = pool.acquire();
      on.cleanup = () => {
        throw boom;
      };
      const thrown = outcome(() => engine.destroyEntity(id));
      expect([thrown, counts()]).toEqual([boom, [0, 0, 1]]);
      delete on.cleanup;
      expect(outcome(() => pool.acquire())).toBe("ok");
    }));

  it("two engines", () =>
    withEngine((first) =>
      withEngine(async (second) => {
        const Actor = defineActor(prefab, () => ({}));
        const Pool = defineActorPool(Actor, { size: 1 });
        const [one, two] = await Promise.all(
          [first, second].map(async (engine) => {
            await engine.use(Actor._plugin);
            await engine.use(Pool.plugin);
            return engine.run(() => useActorPool(Pool));
          }),
        );
        const id = one?.acquire();
        expect(two?.acquire()).toBe(id);
        if (id !== undefined) first.destroyEntity(id);
        expect([one?.stats().active, two?.stats().active]).toEqual([0, 1]);
      }),
    ));

  it("stale slot", () =>
    withEngine(async (engine) => {
      const { pool, log, on, counts, end } = await poolOf(engine, 2);
      on.start = end("destroyEntity");
      const dead = pool.acquire();
      delete on.start;
      log.length = 0;
      const next = pool.acquire();
      expect([entityIndex(next) === entityIndex(dead), log, counts()]).toEqual([
        true,
        ["pool:acquire"],
        [1, 0, 2],
      ]);
      pool.release(next);
      await engine.advance(STEP);
      expect(counts()).toEqual([0, 1, 2]);
    }));
});
