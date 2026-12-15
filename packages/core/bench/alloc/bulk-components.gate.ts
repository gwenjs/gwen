import { expect, test } from "vitest";

import thresholdsFile from "../alloc-thresholds.json" with { type: "json" };
import { createEntityId, entityGeneration, entityIndex } from "../../src/types/entity";
import type { EntityId } from "../../src/engine/engine-api";
import { defineSystem, onUpdate } from "../../src/system/runtime/define-system";
import { parseAllocThresholds } from "./evaluate-alloc-gate";
import { measureFrameAllocations, type AllocScenario } from "./measure";
import { configFor, measurePath } from "./run-path";
import { createScenario } from "./scenarios";

const thresholds = parseAllocThresholds(thresholdsFile);

/** Slope limit of the line, in bytes per entity per frame. */
const MAX_SLOPE = 8;
/** One frame of 1000 entities may not allocate more than this once the per-entity cost is gone. */
const MAX_BYTES_PER_FRAME = 8192;
/** Largest gap between the best and the worst of 30 measures. */
const MAX_SPREAD = 1024;
const MEASURES = 30;

function entityCounts(): [number, number] {
  const e1 = thresholds.entities[0];
  const e2 = thresholds.entities[1];
  if (e1 === undefined || e2 === undefined || e2 === e1) {
    throw new Error("[ALLOC GATE] thresholds.entities must be [E1, E2]");
  }
  return [e1, e2];
}

/**
 * Bulk write then read on ids that carry a generation: half of the entities
 * sit on a slot that was freed and created again, the other half are fresh.
 * The build checks that each entity reads back its own values.
 */
function recycledSlotsScenario(): AllocScenario {
  return {
    name: "bulk.components",
    async build(handle, entities) {
      const { bridge } = handle;
      const posType = bridge.registerComponent(new Uint8Array([0, 0]));
      const half = entities >> 1;
      const first = Array.from({ length: entities }, () => bridge.createEntity());
      for (let i = 0; i < half; i++) {
        expect(bridge.deleteEntity(first[i]!.index, first[i]!.generation)).toBe(true);
      }
      const again = Array.from({ length: half }, () => bridge.createEntity());
      const live = [...again, ...first.slice(half)];
      const bytes = new Uint8Array(8);
      const ids: EntityId[] = [];
      for (const created of live) {
        expect(bridge.addComponent(created.index, created.generation, posType, bytes)).toBe(true);
        ids.push(createEntityId(created.index, created.generation));
      }
      expect(ids.some((id) => entityIndex(id) > 0 && entityGeneration(id) > 0)).toBe(true);

      const written = new Float32Array(entities * 2);
      for (let i = 0; i < entities; i++) {
        written[i * 2] = i + 1;
        written[i * 2 + 1] = -(i + 1) / 2;
      }
      bridge.writeComponentsBulk(ids, posType, written);
      expect(Array.from(bridge.readComponentsBulk(ids, posType, 8))).toEqual(Array.from(written));

      const system = defineSystem("alloc-bulk-recycled", () => {
        onUpdate(() => {
          const data = bridge.readComponentsBulk(ids, posType, 8);
          bridge.writeComponentsBulk(ids, posType, data);
        });
      });
      await handle.engine.use(system());
    },
  };
}

test("bulk.components allocates no byte per entity", async () => {
  const row = await measurePath("bulk.components", thresholds);
  expect(row.bytesPerEntityFrame).toBeLessThanOrEqual(MAX_SLOPE);
});

test("thirty measures of bulk.components stay in one tight low band", async () => {
  const [e1] = entityCounts();
  const cfg = configFor("bulk.components", thresholds);
  const bytes: number[] = [];
  for (let i = 0; i < MEASURES; i++) {
    bytes.push(await measureFrameAllocations(createScenario("bulk.components"), e1, cfg));
  }
  const highest = Math.max(...bytes);
  const lowest = Math.min(...bytes);
  expect(highest).toBeLessThanOrEqual(MAX_BYTES_PER_FRAME);
  expect(highest - lowest).toBeLessThanOrEqual(MAX_SPREAD);
});

test("bulk write then read on a recycled slot keeps each entity own values at zero slope", async () => {
  const [e1, e2] = entityCounts();
  const cfg = configFor("bulk.components", thresholds);
  const atE1 = await measureFrameAllocations(recycledSlotsScenario(), e1, cfg);
  const atE2 = await measureFrameAllocations(recycledSlotsScenario(), e2, cfg);
  expect((atE2 - atE1) / (e2 - e1)).toBeLessThanOrEqual(MAX_SLOPE);
});
