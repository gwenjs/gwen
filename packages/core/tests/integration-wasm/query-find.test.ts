/** `Query.first`, `find` and `some` on real wasm. */
import { expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";

import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index";
import type { GwenEngine } from "../../src/engine/types/engine";
import { defineComponent, Types } from "../../src/schema";
import { defineSystem, onUpdate, useQuery } from "../../src/system/index";
import type { Query, QueryChunk } from "../../src/system/index";
import type { EntityId } from "../../src/types/entity";
import { measureAllocations } from "./allocation.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const Health = defineComponent({ name: "QueryFindHealth", schema: { hp: Types.f32 } });
const Tag = defineComponent({ name: "QueryFindTag", schema: { tag: Types.u32 } });

type Defs = readonly [typeof Health];
type Test = (chunk: QueryChunk<Defs>, row: number) => boolean;

const boom = new Error("boom");
const fail = (): never => {
  throw boom;
};
const always = (): boolean => true;
const dead: Test = (chunk, row) => (chunk.get(Health).hp[row] ?? 0) <= 0;
const hpIs =
  (hp: number): Test =>
  (chunk, row) =>
    chunk.get(Health).hp[row] === hp;
const searches = (query: Query<Defs>) => [query.first(), query.find(always), query.some(always)];

/** A real engine and a `Health` query whose three searches exist. The engine is disposed after. */
async function withQuery(
  body: (query: Query<Defs>, engine: GwenEngine, handle: RealEngineHandle) => unknown,
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 2048 });
  try {
    const query = handle.engine.run(() => useQuery([Health]));
    const types = [typeof query.first, typeof query.find, typeof query.some];
    expect(types).toEqual(["function", "function", "function"]);
    await body(query, handle.engine, handle);
  } finally {
    await handle.dispose();
  }
}

/** A tagged entity lives in a second archetype. */
function spawn(engine: GwenEngine, hp: number, tagged = false): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Health, { hp });
  if (tagged) engine.addComponent(id, Tag, { tag: 1 });
  return id;
}

/** The value `fn` throws. */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The code and composable of the `GwenError` that `fn` throws. */
function refusal(fn: () => unknown): unknown {
  const error = thrownBy(fn);
  return error instanceof GwenError ? `${error.code} ${error.composable}` : error;
}

/** A query owned by a system: `engine.unuse(name)` releases it. */
async function ownedBy(engine: GwenEngine, name: string): Promise<Query<Defs> | undefined> {
  const made: Query<Defs>[] = [];
  await engine.use(defineSystem(name, () => void made.push(useQuery([Health])))());
  return made[0];
}

it("first id", () =>
  withQuery((query, engine) => {
    expect(query.first()).toBeUndefined();
    const a = spawn(engine, 1);
    const b = spawn(engine, 2);
    expect(query.first()).toBe(a);
    engine.destroyEntity(a);
    expect(query.first()).toBe(b);
    engine.destroyEntity(b);
    expect(query.first()).toBeUndefined();
  }));

it("find by life", () =>
  withQuery((query, engine) => {
    spawn(engine, 10);
    const down = spawn(engine, 0);
    spawn(engine, 5);
    expect(query.find(dead)).toBe(down);
  }));

it("archetypes and no match", () =>
  withQuery((query, engine) => {
    const nothing = engine.run(() => useQuery([]));
    expect([query.find(dead), query.some(dead)]).toEqual([undefined, false]);
    spawn(engine, 10);
    const tagged = spawn(engine, 0, true);
    const seen: unknown[] = [];
    const found = query.find((chunk, row) => {
      seen.push(chunk.get(Health).hp[row]);
      return dead(chunk, row);
    });
    expect(found).toBe(tagged);
    expect(seen).toEqual([10, 0]);
    expect(query.some(dead)).toBe(true);
    expect([query.find(hpIs(99)), query.some(hpIs(99))]).toEqual([undefined, false]);
    const none = [nothing.first(), nothing.find(always), nothing.some(always)];
    expect(none).toEqual([undefined, undefined, false]);
  }));

it("stops at first match", () =>
  withQuery((query, engine) => {
    spawn(engine, 10);
    const down = spawn(engine, 0);
    spawn(engine, 5);
    spawn(engine, 0, true);
    let calls = 0;
    const counted: Test = (chunk, row) => {
      calls += 1;
      return dead(chunk, row);
    };
    expect([query.find(counted), calls]).toEqual([down, 2]);
    calls = 0;
    expect([query.some(counted), calls]).toEqual([true, 2]);
  }));

it("closes the loop", () =>
  withQuery(async (query, engine) => {
    spawn(engine, 10);
    /** A spawn made now is applied at once: it is alive and a search sees it. */
    const spawnIsSeen = (hp: number): void => {
      const id = spawn(engine, hp);
      expect([engine.isAlive(id), query.find(hpIs(hp))]).toEqual([true, id]);
    };
    expect(thrownBy(() => query.find(fail))).toBe(boom);
    spawnIsSeen(1);
    expect(thrownBy(() => query.some(fail))).toBe(boom);
    spawnIsSeen(2);
    expect(query.first()).toBeDefined();
    spawnIsSeen(3);
    expect(query.find(always)).toBeDefined();
    spawnIsSeen(4);
    expect(query.some(always)).toBe(true);
    spawnIsSeen(5);

    // A release from inside a loop: the loop is refused, and closed all the same.
    let unused: Promise<void> | undefined;
    const searched = await ownedBy(engine, "QueryFindSearched");
    const release = (): boolean => {
      unused = engine.unuse("QueryFindSearched");
      return false;
    };
    const refused = refusal(() => searched?.find(release));
    await unused;
    spawnIsSeen(6);
    expect(refused).toBe("CORE:QUERY_INVALID Query.find");
    const walked = await ownedBy(engine, "QueryFindWalked");
    const walk = (): void => {
      for (const _chunk of walked ?? []) unused = engine.unuse("QueryFindWalked");
    };
    expect(refusal(walk)).toBe("CORE:QUERY_INVALID useQuery");
    await unused;
    spawnIsSeen(7);
  }));

it("skips sleeping", () =>
  withQuery(async (query, engine, handle) => {
    const Actor = defineActor(definePrefab([{ def: Health, defaults: { hp: 10 } }]), () => ({}));
    await engine.use(Actor._plugin);
    const Pool = defineActorPool(Actor, { size: 1 });
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    await handle.advance(1, STEP);
    const id = pool.acquire();
    expect(searches(query)).toEqual([id, id, true]);
    pool.release(id);
    await handle.advance(1, STEP);
    expect(searches(query)).toEqual([undefined, undefined, false]);
    const again = pool.acquire();
    expect(searches(query)).toEqual([again, again, true]);
  }));

it("no allocation", { timeout: 120_000 }, () =>
  withQuery(async (query, engine) => {
    for (let n = 0; n < 1000; n += 1) spawn(engine, n === 500 ? 0 : 10);
    const ops = 2000;
    const calls = [() => query.first(), () => query.find(dead), () => query.some(dead)];
    for (const [at, search] of calls.entries()) {
      const many = (): void => {
        for (let n = 0; n < ops; n += 1) search();
      };
      const inLoop = (): void => {
        for (const _chunk of query) {
          many();
          break;
        }
      };
      const inSearch = (): void => {
        query.some(() => {
          many();
          return true;
        });
      };
      for (const run of [many, inLoop, inSearch]) {
        const report = await measureAllocations(run, { warmup: 4, ops });
        expect(report.bytesPerOp, `search ${at} in ${run.name}`).toBeLessThan(1);
      }
    }
  }),
);

it("nested searches", () =>
  withQuery((query, engine) => {
    const [a, b, c] = [spawn(engine, 1), spawn(engine, 2), spawn(engine, 3)];
    const found: unknown[] = [];
    const seen: unknown[][] = [];
    for (const chunk of query) {
      for (let row = 0; row < chunk.count; row += 1) {
        const hit = query.find((inner, at) => {
          const last = query.find(hpIs(3));
          seen.push([chunk.entityId(row), inner.entityId(at), last]);
          return hpIs(2)(inner, at);
        });
        found.push(hit);
      }
    }
    expect(found).toEqual([b, b, b]);
    expect(seen).toEqual([a, b, c].flatMap((outer) => [a, b].map((inner) => [outer, inner, c])));
    let spawned: EntityId | undefined;
    const inside: unknown[] = [];
    for (const chunk of query) {
      inside.push(thrownBy(() => query.find(fail)));
      spawned = spawn(engine, 9);
      inside.push(query.some(hpIs(9)), chunk.entityId(0));
    }
    // The inner throw closed its own loop only: the spawn waited for the outer one.
    expect(inside).toEqual([boom, false, a]);
    expect(query.find(hpIs(9))).toBe(spawned);
  }));

it("change waits", () =>
  withQuery((query, engine) => {
    for (const hp of [1, 2, 3]) spawn(engine, hp);
    const visited: unknown[] = [];
    const found = query.find((chunk, row) => {
      visited.push(chunk.get(Health).hp[row]);
      engine.destroyEntity(chunk.entityId(row));
      return false;
    });
    expect([found, visited, query.first()]).toEqual([undefined, [1, 2, 3], undefined]);
    const last = spawn(engine, 4);
    let seenInside: boolean | undefined;
    const matched = query.find((chunk, row) => {
      engine.destroyEntity(chunk.entityId(row));
      spawn(engine, 5);
      seenInside = query.some(hpIs(5));
      return true;
    });
    expect([matched, seenInside]).toEqual([last, false]);
    expect([engine.isAlive(last), query.some(hpIs(5))]).toEqual([false, true]);
  }));

it("released query", () =>
  withQuery(async (_query, engine) => {
    const query = await ownedBy(engine, "QueryFindReleased");
    await engine.unuse("QueryFindReleased");
    expect(refusal(() => query?.first())).toBe("CORE:QUERY_INVALID Query.first");
    expect(refusal(() => query?.find(always))).toBe("CORE:QUERY_INVALID Query.find");
    expect(refusal(() => query?.some(always))).toBe("CORE:QUERY_INVALID Query.some");
  }));

it("two engines", () =>
  withQuery((first, one) =>
    withQuery((second, two) => {
      spawn(one, 1);
      const inOne = spawn(one, 2);
      const inTwo = spawn(two, 3);
      const across: unknown[] = [];
      const found = first.find((chunk, row) => {
        across.push(second.find(hpIs(3)));
        return hpIs(2)(chunk, row);
      });

      expect([found, across]).toEqual([inOne, [inTwo, inTwo]]);
      expect([first.some(hpIs(3)), second.some(hpIs(2))]).toEqual([false, false]);
    }),
  ));

it("no warning", () =>
  withQuery(async (_query, engine, handle) => {
    const id = spawn(engine, 0);
    const found: unknown[] = [];
    let accessors = false;
    await engine.use(
      defineSystem("QueryFindQuiet", () => {
        const query = useQuery([Health]);
        onUpdate(() => {
          found.push(query.first(), query.find(dead), query.some(dead));
          if (accessors) query.each();
        });
      })(),
    );
    const codes: string[] = [];
    const off = engine.errors.on((event) => {
      if (event.code === "CORE:QUERY_PER_ENTITY_PATH") codes.push(event.code);
    });
    try {
      await handle.advance(1, STEP);
      expect([found, codes]).toEqual([[id, id, true], []]);
      // Control: the per-entity path of the same hook is heard here, in a dev build.
      accessors = true;
      await handle.advance(1, STEP);
      expect(codes).toEqual(__GWEN_DEV__ ? ["CORE:QUERY_PER_ENTITY_PATH"] : []);
    } finally {
      off();
    }
  }));
