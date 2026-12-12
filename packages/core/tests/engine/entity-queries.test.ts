/**
 * The id lists and live queries of an engine, tested on their own over a real light bridge.
 * The alive epoch and the slot span are counters the test owns and feeds from real spawns.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Types, defineComponent } from "../../src/schema";
import { createEngine } from "../../src/node";
import type { GwenEngine } from "../../src/engine/engine-types";
import { componentRegistryFor } from "../../src/engine/engine-component-registry";
import {
  EntityQueries,
  type EntityQueriesBridge,
  type EntityQueriesDeps,
} from "../../src/engine/entity-queries";
import { entityGeneration, entityIndex, type EntityId } from "../../src/types/entity";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const Velocity = defineComponent({
  name: "Velocity",
  schema: { dx: Types.f32, dy: Types.f32 },
  defaults: { dx: 0, dy: 0 },
});

const Never = defineComponent({
  name: "NeverRegistered",
  schema: { n: Types.f32 },
  defaults: { n: 0 },
});

const engines: GwenEngine[] = [];

afterEach(async () => {
  const pending = engines.splice(0);
  for (const engine of pending) await engine.stop();
});

/** One engine, its counters, and a queries unit that reads them through closures. */
async function open(wrap?: (bridge: EntityQueriesBridge) => EntityQueriesBridge) {
  const engine = await createEngine({ maxEntities: 8 });
  engines.push(engine);
  const bridge = engine.inject("wasm:bridge");
  const counters = { epoch: 0, span: 0 };
  const reads: EntityId[] = [];
  const deps: EntityQueriesDeps = {
    bridge: wrap === undefined ? bridge : wrap(bridge),
    typeIdOf: (name) => componentRegistryFor(engine).get(name),
    linearMemory: () => engine.memory.linearMemory(),
    aliveEpoch: () => counters.epoch,
    slotSpan: () => counters.span,
    read: (id, def) => {
      reads.push(id);
      return engine.getComponent(id, def);
    },
  };
  const queries = new EntityQueries(deps);
  /** A real spawn. The counters move as the entry's do. */
  const spawn = (): EntityId => {
    const id = engine.createEntity();
    counters.epoch += 1;
    counters.span = Math.max(counters.span, entityIndex(id) + 1);
    return id;
  };
  const kill = (id: EntityId): void => {
    engine.destroyEntity(id);
    counters.epoch += 1;
  };
  const sleep = (id: EntityId, dormant: boolean): void => {
    bridge.setEntityDormant(entityIndex(id), entityGeneration(id), dormant);
  };
  return { engine, bridge, queries, counters, reads, spawn, kill, sleep };
}

function idsOf(query: Iterable<{ id: EntityId }>): EntityId[] {
  const ids: EntityId[] = [];
  for (const entity of query) ids.push(entity.id);
  return ids;
}

const sorted = (ids: readonly EntityId[]): EntityId[] => [...ids].sort((a, b) => (a < b ? -1 : 1));

describe("EntityQueries", () => {
  it("resolveIds([]) lists alive ids and caches until the alive epoch moves", async () => {
    const { engine, bridge, queries, counters, spawn, kill, sleep } = await open();
    expect(queries.resolveIds([])).toEqual([]);
    const first = spawn();
    const second = spawn();
    // Only an entity with a row can sleep.
    engine.addComponent(second, Position, { x: 1, y: 1 });
    sleep(second, true);
    expect(bridge.isEntityDormant(entityIndex(second), entityGeneration(second))).toBe(true);

    const listed = queries.resolveIds([]);

    // Dormant rows stay in the empty-list path.
    expect(sorted(listed)).toEqual(sorted([first, second]));
    expect(queries.resolveIds([])).toBe(listed);

    // A spawn that the counters do not see leaves the cached array in place.
    const hidden = counters.epoch;
    const third = spawn();
    counters.epoch = hidden;
    expect(queries.resolveIds([])).toBe(listed);
    counters.epoch += 1;

    const afterSpawn = queries.resolveIds([]);
    expect(afterSpawn).not.toBe(listed);
    expect(sorted(afterSpawn)).toEqual(sorted([first, second, third]));
    expect(queries.resolveIds([])).toBe(afterSpawn);

    kill(first);
    const afterKill = queries.resolveIds([]);
    expect(afterKill).not.toBe(afterSpawn);
    expect(sorted(afterKill)).toEqual(sorted([second, third]));
  });

  it("resolveIds refills the same array after a dormancy toggle", async () => {
    const { engine, queries, spawn, sleep } = await open();
    const awake = spawn();
    const toggled = spawn();
    engine.addComponent(awake, Position, { x: 1, y: 1 });
    engine.addComponent(toggled, Position, { x: 2, y: 2 });

    const ids = queries.resolveIds([Position]);
    expect(sorted(ids)).toEqual(sorted([awake, toggled]));
    expect(queries.resolveIds([Position])).toBe(ids);

    sleep(toggled, true);
    const asleep = queries.resolveIds([Position]);
    expect(asleep).toBe(ids);
    expect([...asleep]).toEqual([awake]);

    sleep(toggled, false);
    const awakened = queries.resolveIds([Position]);
    expect(awakened).toBe(ids);
    expect(sorted(awakened)).toEqual(sorted([awake, toggled]));
  });

  it("resolveIds returns [] for an unregistered type", async () => {
    const { engine, queries, spawn } = await open();
    const id = spawn();
    engine.addComponent(id, Position, { x: 1, y: 1 });

    expect(queries.resolveIds([Never])).toEqual([]);
    expect(queries.resolveIds([Position, Never])).toEqual([]);

    // Once the type is registered the same key resolves, so the miss was not cached.
    engine.addComponent(id, Never, { n: 4 });
    expect(queries.resolveIds([Never])).toEqual([id]);
  });

  it("createLiveQuery([]) skips dormant ids", async () => {
    const { engine, bridge, queries, spawn, sleep } = await open();
    const awake = spawn();
    const asleep = spawn();
    engine.addComponent(asleep, Position, { x: 1, y: 1 });
    sleep(asleep, true);
    expect(bridge.isEntityDormant(entityIndex(asleep), entityGeneration(asleep))).toBe(true);

    const live = queries.createLiveQuery([]);

    expect(idsOf(live)).toEqual([awake]);
    expect(sorted(queries.resolveIds([]))).toEqual(sorted([awake, asleep]));
    sleep(asleep, false);
    expect(sorted(idsOf(live))).toEqual(sorted([awake, asleep]));
  });

  it("createLiveQuery([Position]) reads the row through the read seam", async () => {
    const { engine, queries, reads, spawn } = await open();
    const id = spawn();
    engine.addComponent(id, Position, { x: 3, y: 4 });

    const rows: { x: number; y: number }[] = [];
    for (const entity of queries.createLiveQuery([Position])) {
      expect(entity.id).toBe(id);
      expect(reads).toEqual([]);
      rows.push(entity.get(Position));
    }

    expect(rows).toEqual([{ x: 3, y: 4 }]);
    expect(reads).toEqual([id]);
  });

  it("releaseQueries releases each handle once", async () => {
    const handles: number[] = [];
    const released: number[] = [];
    const { engine, bridge, queries, spawn } = await open((real) => ({
      storageGeneration: () => real.storageGeneration(),
      registerQuery: (typeIds) => {
        const handle = real.registerQuery(typeIds);
        handles.push(handle);
        return handle;
      },
      queryChunks: (query) => real.queryChunks(query),
      releaseQuery: (query) => {
        released.push(query);
        real.releaseQuery(query);
      },
      isActive: () => real.isActive(),
      isEntityDormant: (index, generation) => real.isEntityDormant(index, generation),
      getEntityGeneration: (index) => real.getEntityGeneration(index),
      isAlive: (index, generation) => real.isAlive(index, generation),
    }));
    const id = spawn();
    engine.addComponent(id, Position, { x: 1, y: 1 });
    engine.addComponent(id, Velocity, { dx: 1, dy: 1 });
    queries.resolveIds([Position]);
    queries.resolveIds([Position, Velocity]);
    expect(handles).toHaveLength(2);
    for (const handle of handles) expect(() => bridge.queryChunks(handle)).not.toThrow();

    queries.releaseQueries();

    expect([...released].sort()).toEqual([...handles].sort());
    for (const handle of handles) expect(() => bridge.queryChunks(handle)).toThrow();

    queries.releaseQueries();

    expect(released).toHaveLength(2);
  });

  it("two engines keep separate id caches", async () => {
    const one = await open();
    const two = await open();
    const first = one.spawn();
    one.engine.addComponent(first, Position, { x: 1, y: 1 });

    const oneAlive = one.queries.resolveIds([]);
    const twoAlive = two.queries.resolveIds([]);
    const oneMembers = one.queries.resolveIds([Position]);
    const twoMembers = two.queries.resolveIds([Position]);

    expect(oneAlive).toEqual([first]);
    expect(twoAlive).toEqual([]);
    expect(oneMembers).toEqual([first]);
    expect(twoMembers).toEqual([]);

    const second = two.spawn();
    two.engine.addComponent(second, Position, { x: 2, y: 2 });
    expect(two.queries.resolveIds([])).toEqual([second]);
    expect(two.queries.resolveIds([Position])).toEqual([second]);
    expect(one.queries.resolveIds([])).toBe(oneAlive);
    expect(one.queries.resolveIds([Position])).toBe(oneMembers);

    one.queries.releaseQueries();
    expect(two.queries.resolveIds([Position])).toEqual([second]);
  });
});
