/** A sensor count written with no flip of `isActive` makes no object. The shared dispatch, Node 22. */
import { afterAll, expect, test } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { measureAllocations } from "@gwenjs/core/testing";
import {
  createPhysicsPlugin,
  type PhysicsAdapter,
  type PhysicsSensorTracker,
} from "@gwenjs/physics-core";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "physics2d:count-gate": null;
  }
}

/**
 * Pairs of one start and one end: the count goes up and down, and stays above 0. Enough of them
 * that the fixed cost of a frame, about 4 KB, is a quarter byte per event.
 */
const PAIRS = 8192;
const EVENTS = 2 * PAIRS + 1;
const STRIDE = 16;
/** Few frames per sample: a count that does allocate must not set off a GC, which drops the sample. */
const FRAMES = 2;
const REPEATS = 15;
const WARMUP = 10;
const SENSOR = 3;
const MAX_BYTES_PER_EVENT = 1;

const engines: Awaited<ReturnType<typeof createEngine>>[] = [];
afterAll(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

/** Slot 1 has the sensor and an owner, slot 2 has none. The last row is one start more. */
function events(): DataView {
  const view = new DataView(new ArrayBuffer(EVENTS * STRIDE));
  for (let index = 0; index < EVENTS; index += 1) {
    const base = index * STRIDE;
    view.setUint32(base, 1, true);
    view.setUint32(base + 4, 2, true);
    view.setUint32(base + 8, index % 2 === 0 ? 1 : 0, true);
    view.setUint16(base + 12, SENSOR, true);
    view.setUint16(base + 14, 0, true);
  }
  return view;
}

test("a count write with no flip allocates nothing", async () => {
  const engine = await createEngine({ maxEntities: 8 });
  engines.push(engine);
  const packed = { view: events(), count: EVENTS };
  const owner = engine.createEntity();
  let sensors: PhysicsSensorTracker | undefined;
  let frames = 0;
  const adapter: PhysicsAdapter<"2d", null> = {
    dim: "2d",
    api: null,
    eventLayout: { stride: STRIDE, idWidth: 2 },
    step: () => void (frames += 1),
    eventView: () => packed,
    resolveEntity: (slot) => (slot === 1 ? owner : undefined),
    resolveSensorId: (_slot, reportedId) => reportedId,
    onEntityDestroy: () => {},
    dispose: () => {},
  };
  const plugin = createPhysicsPlugin(
    "count-gate",
    "physics2d:count-gate",
    (_engine, _config, ctx) => {
      sensors = ctx.sensors;
      return adapter;
    },
    { defaults: {} },
  );
  await engine.use(plugin());
  let flips = 0;
  engine.hooks.hook("physics:sensor:changed", () => void (flips += 1));
  // Above 0 from the start: no event of a frame turns the sensor off.
  sensors?.update(owner, SENSOR, true);
  await engine.startExternal();

  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    const report = await measureAllocations(
      async () => {
        for (let frame = 0; frame < FRAMES; frame += 1) await engine.advance(1 / 60);
      },
      { warmup: WARMUP, ops: FRAMES * EVENTS },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  // Each frame wrote its events: one more of the sensor stays.
  expect([sensors?.read(owner, SENSOR), flips]).toEqual([
    { contactCount: 1 + frames, isActive: true },
    0,
  ]);
  const median = [...samples].sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
  console.log(`${median.toFixed(2)} B per event over ${frames} frames of ${EVENTS} events`);
  expect(median).toBeLessThanOrEqual(MAX_BYTES_PER_EVENT);
});
