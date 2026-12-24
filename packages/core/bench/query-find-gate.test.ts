/** `Query.find` costs what the same chunk loop written by hand costs. */
import { expect, test } from "vitest";
import { createEngine } from "../src/node";
import { defineComponent, Types } from "../src/schema";
import { useQuery, type Query, type QueryChunk } from "../src/system/runtime/define-system";
import type { EntityId } from "../src/types/entity";
import { reportGate } from "./perf";

const Health = defineComponent({ name: "QueryFindGateHealth", schema: { hp: Types.f32 } });
type Defs = readonly [typeof Health];
type Test = (chunk: QueryChunk<Defs>, row: number) => boolean;

const COUNT = 10_000;
const MATCH = COUNT / 2;
const CALLS = 50;
const SAMPLES = 41;

const dead: Test = (chunk, row) => (chunk.get(Health).hp[row] ?? 0) <= 0;

/** The loop a system writes without `find`. */
function byHand(query: Query<Defs>, match: Test): EntityId | undefined {
  for (const chunk of query) {
    const count = chunk.count;
    for (let row = 0; row < count; row += 1) {
      if (match(chunk, row)) return chunk.entityId(row);
    }
  }
  return undefined;
}

const median = (values: number[]): number =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

test("cost gate", async () => {
  const engine = await createEngine({ maxEntities: COUNT });
  try {
    const query = engine.run(() => useQuery([Health]));
    expect(typeof query.find).toBe("function");
    const ids = Array.from({ length: COUNT }, () => engine.createEntity());
    ids.forEach((id, i) => engine.addComponent(id, Health, { hp: i === MATCH ? 0 : 1 }));

    const found = new Set<EntityId | undefined>();
    const time = (search: () => EntityId | undefined): number => {
      const start = performance.now();
      for (let i = 0; i < CALLS; i += 1) found.add(search());
      return performance.now() - start;
    };
    const hand = () => byHand(query, dead);
    const find = () => query.find(dead);
    // Interleaved: a slow moment of the machine hits both. The first half is the warm-up.
    const runs = Array.from({ length: 2 * SAMPLES }, () => [time(hand), time(find)] as const);
    const typical = (at: 0 | 1) => median(runs.slice(SAMPLES).map((run) => run[at]));

    expect([...found]).toEqual([ids[MATCH]]);
    const ratio = typical(1) / typical(0);
    reportGate("Query.find / hand loop", ratio, 1.3, "<=");
    expect(ratio).toBeLessThanOrEqual(1.3);
  } finally {
    await engine.stop();
  }
});
