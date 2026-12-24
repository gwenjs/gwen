/** On real wasm, a release asked at any moment of a pooled life ends that life only. */
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { useQuery } from "../../src/system/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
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
import { createRealEngine } from "./harness.js";

const STEP = 1 / 60;
const Body = defineComponent({
  name: "PoolReleaseAnyMomentBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const Mark = defineComponent({
  name: "PoolReleaseAnyMomentMark",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const boom = new Error("boom");
/** The log of one life acquired, released and flushed. */
const RELEASED = ["pool:acquire", "release", "pool:release"];

/** What a test runs in each moment of a life, with the id of the actor. */
type On = Partial<
  Record<"factory" | "start" | "reset" | "enable" | "disable" | "release", (self: EntityId) => void>
>;

/** Run `body` with `count` fresh engines, then dispose each. */
async function withEngines(
  count: number,
  body: (engines: readonly GwenEngine[]) => Promise<void>,
): Promise<void> {
  const handles: Awaited<ReturnType<typeof createRealEngine>>[] = [];
  try {
    for (let i = 0; i < count; i += 1) {
      const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
      handles.push(handle);
      await handle.advance(0, STEP);
    }
    await body(handles.map((handle) => handle.engine));
  } finally {
    for (const handle of handles) await handle.dispose();
  }
}

/** One actor and its pool, and `open` to install them on an engine. */
function defs(name: string, size = 2) {
  const on: On = {};
  const log: string[] = [];
  const children = new Map<EntityId, ChildrenHandle>();
  const Actor = defineActor(name, prefab, () => {
    const self = useEntityId();
    children.set(self, useChildren());
    onStart(() => on.start?.(self));
    onReset(() => on.reset?.(self));
    onEnable(() => on.enable?.(self));
    onDisable(() => on.disable?.(self));
    onRelease(() => {
      log.push("release");
      on.release?.(self);
    });
    on.factory?.(self);
    return {};
  });
  const Pool = defineActorPool(Actor, { size });

  async function open(engine: GwenEngine) {
    await engine.use(Actor._plugin);
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    pool.hooks.hook("pool:acquire", () => void log.push("pool:acquire"));
    pool.hooks.hook("pool:release", () => void log.push("pool:release"));
    /** `[active, available, acquireCount]`. */
    const counts = (): number[] => {
      const { active, available, acquireCount } = pool.stats();
      return [active, available, acquireCount];
    };
    /** One life acquired, released and flushed, with an empty log. */
    const dormant = async (): Promise<EntityId> => {
      const id = pool.acquire();
      pool.release(id);
      await engine.advance(STEP);
      log.length = 0;
      return id;
    };
    return { pool, counts, dormant };
  }

  return { on, log, children, open };
}

/** `body` on a fresh engine that holds the pool of `defs(name)`. */
async function withPool(
  name: string,
  body: (
    t: Omit<ReturnType<typeof defs>, "open"> & Awaited<ReturnType<ReturnType<typeof defs>["open"]>>,
    engine: GwenEngine,
  ) => Promise<void>,
): Promise<void> {
  await withEngines(1, async ([engine]) => {
    if (!engine) throw new Error("no engine");
    const { open, ...rest } = defs(name);
    await body({ ...rest, ...(await open(engine)) }, engine);
  });
}

type Pooled = Parameters<Parameters<typeof withPool>[1]>[0];

/** A later life of the dormant slot releases itself in `onReset`: what the frame logs. */
async function laterLife({ pool, on, log }: Pooled, engine: GwenEngine): Promise<string[]> {
  on.reset = (self) => pool.release(self);
  log.length = 0;
  pool.acquire();
  await engine.advance(STEP);
  return [...log];
}

/** Run `body` once inside an open chunk loop. */
function inLoop(engine: GwenEngine, body: () => void): void {
  engine.addComponent(engine.createEntity(), Mark, { x: 0 });
  for (const _chunk of engine.run(() => useQuery([Mark]))) body();
}

/** Two first lives of a full pool release themselves at `at`. */
async function firstLivesRelease(at: "factory" | "start"): Promise<void> {
  await withPool(`AnyFirst${at}`, async ({ pool, on, log, counts }, engine) => {
    on[at] = (self) => pool.release(self);
    const ids = [pool.acquire(), pool.acquire()];
    expect(ids.map((id) => engine.isAlive(id))).toEqual([true, true]);

    await engine.advance(STEP);

    expect(log).toEqual([
      "pool:acquire",
      "pool:acquire",
      "release",
      "pool:release",
      "release",
      "pool:release",
    ]);
    expect(counts()).toEqual([0, 2, 2]);
  });
}

it("release in the factory", async () => {
  await firstLivesRelease("factory");
});

it("release in onStart", async () => {
  await firstLivesRelease("start");
});

it("release in onReset", async () => {
  await withPool("AnyReset", async ({ pool, on, log, counts, dormant }, engine) => {
    const first = await dormant();
    on.reset = (self) => pool.release(self);
    const id = pool.acquire();
    expect([id === first, ...counts()]).toEqual([true, 1, 0, 2]);

    await engine.advance(STEP);

    expect(log).toEqual(RELEASED);
    expect(counts()).toEqual([0, 1, 2]);
  });
});

it("release in onEnable", async () => {
  const seen: unknown[] = [];
  const expected: unknown[] = [];
  for (const from of ["onEnable", "actor:enable"] as const) {
    for (const where of ["frame", "loop"] as const) {
      await withPool(`AnyEnable${from}${where}`, async (t, engine) => {
        const { pool, on, log, counts } = t;
        const first = await t.dormant();
        if (from === "onEnable") on.enable = (self) => pool.release(self);
        else engine.hooks.hook("actor:enable", () => pool.release(first));
        if (where === "loop") inLoop(engine, () => void pool.acquire());
        else pool.acquire();

        await engine.advance(STEP);

        seen.push([from, where, [...log], counts()]);
      });
      expected.push([from, where, RELEASED, [0, 1, 2]]);
    }
  }
  expect(seen).toEqual(expected);
});

it("release in a chunk loop", async () => {
  const seen: unknown[] = [];
  const expected: unknown[] = [];
  for (const at of ["factory", "start", "reset", "enable"] as const) {
    const reused = at === "reset" || at === "enable";
    await withPool(`AnyLoop${at}`, async (t, engine) => {
      const { pool, on, log, counts } = t;
      if (reused) await t.dormant();
      on[at] = (self) => pool.release(self);
      inLoop(engine, () => void pool.acquire());

      await engine.advance(STEP);

      seen.push([at, [...log], counts()]);
    });
    expected.push([at, RELEASED, [0, 1, reused ? 2 : 1]]);
  }
  expect(seen).toEqual(expected);
});

/** A release asked at `at`, while a life ends, leaves the life acquired next frame alone. */
async function endingLifeSpares(at: "disable" | "release"): Promise<void> {
  await withPool(`AnyEnding${at}`, async ({ pool, on, log, counts }, engine) => {
    on[at] = (self) => pool.release(self);
    const id = pool.acquire();
    pool.release(id);
    await engine.advance(STEP);
    const next = pool.acquire();

    await engine.advance(STEP);

    expect([next === id, ...counts()]).toEqual([true, 1, 0, 2]);
    expect(log).toEqual([...RELEASED, "pool:acquire"]);
  });
}

it("onDisable spares the next life", async () => {
  await endingLifeSpares("disable");
});

it("onRelease spares the next life", async () => {
  await endingLifeSpares("release");
});

it("rollback leaves no release", async () => {
  await withPool("AnyRollback", async (t, engine) => {
    const { pool, on, counts } = t;
    await t.dormant();
    on.reset = (self) => {
      pool.release(self);
      throw boom;
    };
    on.disable = (self) => pool.release(self);
    expect(() => pool.acquire()).toThrow(boom);
    delete on.reset;
    delete on.disable;
    const id = pool.acquire();

    await engine.advance(STEP);

    expect(counts()).toEqual([1, 0, 2]);
    pool.release(id);
    await engine.advance(STEP);
    expect(await laterLife(t, engine)).toEqual(RELEASED);
  });
});

it("two calls release once", async () => {
  await withPool("AnyTwice", async ({ pool, on, log, counts }, engine) => {
    on.factory = (self) => {
      pool.release(self);
      pool.release(self);
    };
    pool.acquire();

    await engine.advance(STEP);
    await engine.advance(STEP);

    expect(log).toEqual(RELEASED);
    expect(counts()).toEqual([0, 1, 1]);
  });
});

it("sleeping actor", async () => {
  await withPool("AnySleeping", async (t, engine) => {
    const { pool, log, counts } = t;
    const id = await t.dormant();
    pool.release(id);
    const again = pool.acquire();

    await engine.advance(STEP);

    expect([again === id, ...counts()]).toEqual([true, 1, 0, 2]);
    expect(log).toEqual(["pool:acquire"]);
    pool.release(id);
    await engine.advance(STEP);
    expect(await laterLife(t, engine)).toEqual(RELEASED);
  });
});

/**
 * An outer actor whose factory acquires an inner one of another pool. `wire` says what each
 * factory releases. Returns the counts of both pools after one frame.
 */
async function nested(
  name: string,
  wire: (ids: {
    outer: () => void;
    outerFromInner: () => void;
    inner: () => void;
    outerThroughInnerPool: () => void;
  }) => { afterAcquire?: () => void; inInner?: () => void },
): Promise<number[][]> {
  let seen: number[][] = [];
  await withEngines(1, async ([engine]) => {
    if (!engine) throw new Error("no engine");
    const outerDefs = defs(`AnyOuter${name}`);
    const innerDefs = defs(`AnyInner${name}`);
    const outer = await outerDefs.open(engine);
    const inner = await innerDefs.open(engine);
    let outerId: EntityId | undefined;
    let innerId: EntityId | undefined;
    const release = (pool: { release(id: EntityId): void }, id: EntityId | undefined): void => {
      if (id === undefined) throw new Error("no actor yet");
      pool.release(id);
    };
    const { afterAcquire, inInner } = wire({
      outer: () => release(outer.pool, outerId),
      outerFromInner: () => release(outer.pool, outerId),
      inner: () => release(inner.pool, innerId),
      outerThroughInnerPool: () => release(inner.pool, outerId),
    });
    innerDefs.on.factory = (self) => {
      innerId = self;
      inInner?.();
    };
    outerDefs.on.factory = (self) => {
      outerId = self;
      inner.pool.acquire();
      afterAcquire?.();
    };
    outer.pool.acquire();

    await engine.advance(STEP);

    seen = [outer.counts(), inner.counts()];
  });
  return seen;
}

it("nested actors", async () => {
  const [released, active] = [
    [0, 1, 1],
    [1, 0, 1],
  ];
  const seen = [
    await nested("Each", (ids) => ({ inInner: ids.inner, afterAcquire: ids.outer })),
    await nested("FromInner", (ids) => ({ inInner: ids.outerFromInner })),
    await nested("Foreign", (ids) => ({ inInner: ids.outerThroughInnerPool })),
  ];
  await withPool("AnyOwnNested", async ({ pool, on, counts }, engine) => {
    let inside = false;
    on.factory = (self) => {
      if (!inside) {
        inside = true;
        pool.acquire();
      }
      pool.release(self);
    };
    pool.acquire();

    await engine.advance(STEP);

    seen.push([counts()]);
  });

  expect(seen).toEqual([[released, released], [released, active], [active, active], [[0, 2, 2]]]);
});

it("two engines", async () => {
  await withEngines(2, async ([a, b]) => {
    if (!a || !b) throw new Error("no engine");
    const { on, open } = defs("AnyTwoEngines");
    const first = await open(a);
    const second = await open(b);
    const other = second.pool.acquire();
    on.factory = (self) => first.pool.release(self);
    const id = first.pool.acquire();

    await a.advance(STEP);
    await b.advance(STEP);

    expect([id === other, first.counts(), second.counts()]).toEqual([true, [0, 1, 1], [1, 0, 1]]);
  });
});

it("release then destroy", async () => {
  await withPool("AnyDestroyed", async (t, engine) => {
    const { pool, on, counts } = t;
    on.start = (self) => {
      pool.release(self);
      engine.destroyEntity(self);
    };
    const dead = pool.acquire();
    expect([engine.isAlive(dead), ...counts()]).toEqual([false, 0, 0, 0]);
    delete on.start;
    const id = pool.acquire();

    await engine.advance(STEP);

    expect(counts()).toEqual([1, 0, 1]);
    pool.release(id);
    await engine.advance(STEP);
    expect(await laterLife(t, engine)).toEqual(RELEASED);
  });
});

it("drain spares the next life", async () => {
  await withPool("AnyDrain", async ({ pool, children, counts }, engine) => {
    const parent = pool.acquire();
    const child = pool.acquire();
    children.get(parent)?.adopt({ entityId: child, api: undefined, moveTo() {}, despawn() {} });
    let again: EntityId | undefined;
    pool.hooks.hook("pool:release", ({ id }) => {
      if (id === child && again === undefined) again = pool.acquire();
    });
    pool.release(parent);
    pool.release(child);

    await engine.advance(STEP);

    expect([again === child, ...counts()]).toEqual([true, 1, 1, 3]);
  });
});
