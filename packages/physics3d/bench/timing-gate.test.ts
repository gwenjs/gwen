/**
 * Wall-clock gates moved out of the unit suite.
 *
 * Same budgets as the former `tests/physics3d.perf.test.ts` and the large-grid
 * case of `tests/gaps.test.ts`. The contact ring buffer and its drain case are
 * gone from the package, so there is no drain gate. The body gate used to time
 * useDynamicBody() over a mocked service; it now times the createBody() call
 * that the composable forwards to, on a real WASM engine, with no mocks. The
 * dispatch gate times the `engine:update` of a `createPhysicsPlugin` plugin, whose
 * adapter hands it 500 packed 3D events, down to the `onContact` of an actor.
 * Each gate times the operation several times and checks the median against the budget, then prints the
 * numbers to the bench output. The behaviour of the same operations is covered
 * by `tests/bulk-operations.test.ts` and `tests/gaps.test.ts`.
 *
 * Skipped unless `BENCH_SLOW` is set, like `packages/physics2d/bench/solver.test.ts`,
 * so the unit suite never asserts elapsed time. The CI Benchmarks job runs it
 * with `pnpm bench:physics3d:ci` (`BENCH_SLOW=1 vitest run --reporter=verbose bench/timing-gate.test.ts`).
 */
import { describe, it, expect } from "vitest";
import { entityIndex } from "@gwenjs/schema";
import { createPhysicsPlugin, onContact, type PhysicsAdapter } from "@gwenjs/physics-core";
import { defineActor, definePrefab } from "#gwen/actor";
import type { EntityId } from "#gwen/core";
import { createRealEngine } from "@gwenjs/core/testing";
import "../src/augment.js";
import { Physics3DPlugin } from "../src/plugin/index.js";
import { createPluginContext } from "../src/plugin/plugin-context.js";
import { fakeEngine } from "../tests/support/fake-engine.js";
import { createPathfindingMethods } from "../src/plugin/pathfinding-service.js";
import { LayerRegistry } from "@gwenjs/physics-core";
import { normalizePhysics3DConfig } from "../src/config.js";
import { ciThreshold, measureMedianMs, reportTiming } from "./perf";

const BENCH_SLOW = Boolean(process.env["BENCH_SLOW"]);

/** Room for the warm-up and sampled runs of the 500-body gate. */
const MAX_ENTITIES = 16_384;

declare module "@gwenjs/schema" {
  interface GwenProvides {
    contactGate: null;
  }
}

/** Contacts of one frame of the dispatch gate. */
const EVENTS = 500;
/** Bytes of one event of the 3D layout. */
const STRIDE = 32;

/** `EVENTS` started contacts between the bodies of slots `a` and `b`, in the 3D layout. */
function packedContacts(a: number, b: number): DataView {
  const view = new DataView(new ArrayBuffer(EVENTS * STRIDE));
  for (let i = 0; i < EVENTS; i++) {
    view.setUint32(i * STRIDE, a, true);
    view.setUint32(i * STRIDE + 4, b, true);
    view.setUint32(i * STRIDE + 8, 1, true);
    view.setUint32(i * STRIDE + 12, i, true);
    view.setUint32(i * STRIDE + 16, i, true);
  }
  return view;
}

describe.skipIf(!BENCH_SLOW)("physics3d timing gates", () => {
  it("creates 500 dynamic bodies in < 20ms (median)", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: MAX_ENTITIES });
    try {
      const { engine } = handle;
      await engine.use(Physics3DPlugin({ maxEntities: MAX_ENTITIES }));
      const physics = engine.inject("physics3d");
      const budget = ciThreshold(20);
      // useDynamicBody() forwards to createBody(entityId, { kind: "dynamic" }).
      const sample = measureMedianMs(
        () => {
          const ids: EntityId[] = [];
          for (let i = 0; i < 500; i++) ids.push(engine.createEntity());
          return ids;
        },
        (ids) => {
          for (const id of ids) physics.createBody(id, { kind: "dynamic" });
        },
      );
      expect(reportTiming("create 500 dynamic bodies", sample, budget)).toBeLessThan(budget);
    } finally {
      await handle.dispose();
    }
  });

  it("dispatches 500 onContact events per frame in < 1ms (median)", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    try {
      const { engine } = handle;
      const owners = new Map<number, EntityId>();
      const frame: { view: DataView; count: number } = {
        view: new DataView(new ArrayBuffer(0)),
        count: 0,
      };
      const adapter: PhysicsAdapter<"3d", null> = {
        dim: "3d",
        api: null,
        eventLayout: { stride: STRIDE, idWidth: 4, flagsAt: 8 },
        step() {},
        eventView: () => frame,
        resolveEntity: (slot) => owners.get(slot),
        resolveSensorId: () => undefined,
        onEntityDestroy() {},
        dispose() {},
      };
      const Gate = createPhysicsPlugin("contact-gate", "contactGate", () => adapter, {
        defaults: {},
      });
      await engine.use(Gate());

      let calls = 0;
      const Listener = defineActor(definePrefab([]), () => {
        onContact(() => {
          calls += 1;
        });
      });
      await engine.use(Listener._plugin);
      const actor = engine.run(() => Listener._plugin.spawn());
      const other = engine.createEntity();
      for (const id of [actor, other]) owners.set(entityIndex(id), id);
      frame.view = packedContacts(entityIndex(actor), entityIndex(other));
      frame.count = EVENTS;

      // The plugin reads events only after a step: each sample steps first, outside the timer.
      const sample = measureMedianMs(
        () => void engine.hooks.callHook("engine:before-update", 1 / 60),
        () => void engine.hooks.callHook("engine:update", 1 / 60),
      );
      // 3 warm-up runs + 21 samples: the timed path reached the actor's callback.
      expect(calls).toBe(24 * EVENTS);
      const budget = ciThreshold(1);
      expect(reportTiming("dispatch 500 onContact events", sample, budget)).toBeLessThan(budget);
    } finally {
      await handle.dispose();
    }
  });

  it("finds a path across a 30x1x30 open grid in < 50ms (median)", () => {
    const ctx = createPluginContext(
      normalizePhysics3DConfig(),
      new LayerRegistry(),
      fakeEngine({}),
    );
    const pathfinding = createPathfindingMethods(ctx);
    pathfinding.initNavGrid3D({
      grid: new Uint8Array(30 * 1 * 30),
      width: 30,
      height: 1,
      depth: 30,
      cellSize: 1,
    });
    const budget = ciThreshold(50);
    const sample = measureMedianMs(
      () => undefined,
      () => {
        pathfinding.findPath3D({ x: 0, y: 0, z: 0 }, { x: 28, y: 0, z: 28 });
      },
    );
    expect(reportTiming("findPath3D 30x1x30 grid", sample, budget)).toBeLessThan(budget);
  });
});
