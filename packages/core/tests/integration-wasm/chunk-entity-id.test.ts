/**
 * `chunk.entityId` after the row count of a chunk changes, on real wasm.
 *
 * Entity 0 is the case under test: index 0 and generation 0 are what a fresh copy of the
 * id cache holds. Every test makes it first and asserts its index.
 */
import { expect, it } from "vitest";

import type { GwenEngine } from "../../src/engine/types/engine";
import { defineComponent, Types } from "../../src/schema";
import { useQuery, type Query } from "../../src/system";
import { entityGeneration, entityIndex, type EntityId } from "../../src/types/entity";
import { measureAllocations } from "./allocation.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const Value = defineComponent({ name: "ChunkIdValue", schema: { v: Types.f32 } });
/** An entity that holds it is in another chunk. */
const Extra = defineComponent({ name: "ChunkIdExtra", schema: { v: Types.f32 } });

type Defs = readonly [typeof Value];

interface Row {
  readonly value: number | undefined;
  readonly id: EntityId;
}

interface World {
  readonly engine: GwenEngine;
  readonly handle: RealEngineHandle;
  readonly query: Query<Defs>;
  /** `ids[n]` holds the value `n`. `ids[0]` is entity 0. */
  readonly ids: readonly EntityId[];
}

/** A real engine with `total` entities of `Value`. The engine is disposed after. */
async function withValues(total: number, body: (world: World) => unknown): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const { engine } = handle;
    const ids = Array.from({ length: total }, () => engine.createEntity());
    ids.forEach((id, value) => engine.addComponent(id, Value, { v: value }));
    expect(ids.slice(0, 1).map((id) => entityIndex(id))).toEqual([0]);
    const query = engine.run(() => useQuery([Value]));
    await body({ engine, handle, query, ids });
  } finally {
    await handle.dispose();
  }
}

/** Every row of one loop, in loop order. */
function readRows(query: Query<Defs>): Row[] {
  const rows: Row[] = [];
  for (const chunk of query) {
    const { v } = chunk.get(Value);
    for (let row = 0; row < chunk.count; row += 1) {
      rows.push({ value: v[row], id: chunk.entityId(row) });
    }
  }
  return rows;
}

/** `value:id` of every row, sorted by value: chunk order is not under test. */
function pairs(query: Query<Defs>): string[] {
  return readRows(query)
    .map(({ value, id }) => `${String(value)}:${String(id)}`)
    .sort();
}

/** What `pairs` must give when each entity of `ids` reads its own id. */
function own(ids: readonly EntityId[]): string[] {
  return ids.map((id, value) => `${String(value)}:${String(id)}`);
}

/**
 * The change of the issue: the first `first` entities change chunk, the loop reads, then the
 * others follow them. The chunk at the first place of the loop changes size.
 */
function moveInTwoSteps({ engine, query, ids }: World, first: number): void {
  for (const id of ids.slice(0, first)) engine.addComponent(id, Extra, { v: 0 });
  expect(pairs(query)).toEqual(own(ids));
  for (const id of ids.slice(first)) engine.addComponent(id, Extra, { v: 0 });
}

it("entity 0 keeps its id when a chunk changes size with 2, 3 and 5 entities", async () => {
  const cases = [
    { first: 1, total: 2 },
    { first: 2, total: 3 },
    { first: 3, total: 5 },
  ];
  for (const { first, total } of cases) {
    await withValues(total, async (world) => {
      moveInTwoSteps(world, first);
      // The step of the change, then two steps after.
      for (let step = 0; step < 3; step += 1) {
        await world.handle.advance(1, STEP);
        expect(pairs(world.query), `${String(total)} entities, step ${String(step)}`).toEqual(
          own(world.ids),
        );
      }
    });
  }
});

it("ids match their rows when entity 0 leaves a chunk and comes back in another row", () =>
  withValues(3, ({ engine, query, ids }) => {
    const rows = (values: readonly number[]): Row[] =>
      values.flatMap((value) => ids.slice(value, value + 1).map((id) => ({ value, id })));

    expect(readRows(query)).toEqual(rows([0, 1, 2]));
    // Smaller.
    for (const id of ids.slice(0, 1)) engine.removeComponent(id, Value);
    expect(readRows(query)).toEqual(rows([2, 1]));
    // Larger, with no read between: entity 0 comes back at the second row.
    for (const id of ids.slice(1)) engine.removeComponent(id, Value);
    for (const value of [1, 0, 2]) {
      for (const id of ids.slice(value, value + 1)) engine.addComponent(id, Value, { v: value });
    }
    expect(readRows(query)).toEqual(rows([1, 0, 2]));
  }));

it("entity 0 reads its own id before and after its slot is made again", () =>
  withValues(4, ({ engine, query, ids }) => {
    expect(pairs(query)).toEqual(own(ids));
    // Four rows become three, and entity 0 takes the last one, with no read between.
    for (const id of ids.slice(3)) engine.removeComponent(id, Value);
    for (const id of ids.slice(0, 1)) {
      engine.removeComponent(id, Value);
      engine.addComponent(id, Value, { v: 0 });
    }
    const kept = ids.slice(0, 3);
    expect(pairs(query)).toEqual(own(kept));
    expect(readRows(query).map((row) => row.value)).toEqual([2, 1, 0]);

    // Same slot, same row, same row count: only the generation differs.
    for (const id of kept.slice(0, 1)) engine.destroyEntity(id);
    const again = engine.createEntity();
    engine.addComponent(again, Value, { v: 0 });
    expect(entityIndex(again)).toBe(0);
    expect(kept.slice(0, 1).map((id) => entityGeneration(id) + 1)).toEqual([
      entityGeneration(again),
    ]);
    expect(pairs(query)).toEqual(own([again, ...kept.slice(1)]));
    expect(readRows(query).map((row) => row.value)).toEqual([2, 1, 0]);
  }));

it("a write by the id read after a chunk change reaches the entity of the row", () =>
  withValues(3, (world) => {
    const { engine, query, ids } = world;
    moveInTwoSteps(world, 2);
    for (const { value, id } of readRows(query)) {
      engine.addComponent(id, Value, { v: (value ?? 0) + 10 });
    }
    expect(ids.map((id) => engine.getComponent(id, Value)?.v)).toEqual([10, 11, 12]);
  }));

it(
  "entityId reads the right ids after a chunk change and then allocates nothing",
  () =>
    withValues(3, async (world) => {
      const { query, ids } = world;
      moveInTwoSteps(world, 2);
      expect(pairs(query)).toEqual(own(ids));

      const passes = 8_000;
      let sum = 0n;
      const report = await measureAllocations(
        () => {
          for (let pass = 0; pass < passes; pass += 1) {
            for (const chunk of query) {
              for (let row = 0; row < chunk.count; row += 1) sum = chunk.entityId(row);
            }
          }
        },
        { warmup: 4, ops: passes * ids.length },
      );

      expect(ids).toContain(sum);
      expect(report.gcCount).toBe(0);
      expect(report.bytesPerOp).toBeLessThan(1);
    }),
  60_000,
);
