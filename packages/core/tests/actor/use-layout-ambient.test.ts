/**
 * `layoutAmbient`: what a host gives the layouts created while it sets up. A default chunk size
 * (an explicit one wins) and a tracker that receives every non-lazy load.
 */
import { afterEach, describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";
import { createEngine } from "../../src/engine/engine-factory";
import type { GwenEngine } from "../../src/engine/types/engine";
import { defineLayout } from "../../src/actor/runtime/define-layout";
import * as layoutModule from "../../src/actor/runtime/use-layout";
import type { LayoutAmbient } from "../../src/actor/runtime/use-layout";
import { placeGroup } from "../../src/actor/runtime/place";
import type { PlaceHandle, UseLayoutOptions } from "../../src/actor/runtime/types";
import { CoreErrorCodes } from "../../src/errors.generated";
import { WasmBridgeImpl } from "../../src/bridge/wasm-bridge";
import { createMockWasmEngine, mockEntitySurface } from "../helpers/mock-wasm-engine";

const { useLayout } = layoutModule;
const FRAME = 1 / 60;

/** Placement mock whose `count_entities` counts every entity created. */
function makePlacementMock() {
  const surface = mockEntitySurface();
  return {
    surface,
    engine: createMockWasmEngine({
      ...surface.exports,
      add_entity_transform: () => {},
      set_entity_parent: () => {},
      set_entity_local_position: () => {},
      bulk_destroy: () => {},
      add_component: () => true,
      get_component_raw: () => new Uint8Array(0),
      update_entity_archetype: () => {},
      remove_entity_from_query: () => {},
      query_entities: () => new Uint32Array(0),
      query_entities_to_buffer: () => 0,
      get_query_result_ptr: () => 0,
      alloc_shared_buffer: () => 0,
      free_shared_buffer: () => {},
      query_read_bulk: () => {},
      query_write_bulk: () => {},
      update_transforms: () => {},
      bulk_destroy_entities: () => {},
    }),
  };
}

const engines: GwenEngine[] = [];

/** One real engine on its own mock WASM bridge, stopped in `afterEach`. */
async function newEngine(): Promise<GwenEngine> {
  const bridge = new WasmBridgeImpl();
  const mock = makePlacementMock();
  bridge._injectMock(mock.engine);
  bridge._injectMockExports({ memory: mock.surface.memory });
  const engine = await createEngine({ _bridge: bridge });
  engines.push(engine);
  return engine;
}

afterEach(async () => {
  while (engines.length > 0) {
    await engines.pop()?.stop();
  }
});

/** A layout of `count` groups keyed `g0..g{count-1}`. */
function groupsLayout(count: number) {
  return defineLayout(() => {
    const refs: Record<string, PlaceHandle<void>> = {};
    for (let i = 0; i < count; i++) refs[`g${i}`] = placeGroup({ at: [i, 0] });
    return refs;
  });
}

/** Run `body` with `ambient` current, and put the slot back to `null` whatever happens. */
function withAmbient<T>(ambient: LayoutAmbient | null, body: () => T): T {
  expect(layoutModule.layoutAmbient).toBeDefined();
  layoutModule.layoutAmbient.current = ambient;
  try {
    return body();
  } finally {
    layoutModule.layoutAmbient.current = null;
  }
}

/** Create a layout in `engine`'s context while `ambient` is current. */
function create(
  engine: GwenEngine,
  ambient: LayoutAmbient | null,
  layout: ReturnType<typeof groupsLayout>,
  options: UseLayoutOptions = {},
) {
  return withAmbient(ambient, () => engine.run(() => useLayout(layout, options)));
}

/** An ambient with this chunk size that keeps the loads it is given. */
function ambientOf(chunkSize: number | undefined, tracked: Promise<void>[] = []): LayoutAmbient {
  return {
    chunkSize,
    track(loading: Promise<void>): void {
      tracked.push(loading);
    },
  };
}

/** What `fn` throws, or `undefined`. */
function thrown(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (error: unknown) {
    return error;
  }
}

describe("useLayout — layoutAmbient", () => {
  it("ambient chunkSize is the default, explicit wins", async () => {
    const engine = await newEngine();
    const base = engine.getStats().entityCount;
    const spawned = (): number => engine.getStats().entityCount - base;

    const byAmbient = create(engine, ambientOf(2), groupsLayout(6), { lazy: true });
    const loadingAmbient = byAmbient.load();
    await engine.advance(FRAME);
    const afterAmbientFrame = spawned();
    await engine.advance(FRAME);
    await engine.advance(FRAME);
    await loadingAmbient;
    const ambientTotal = spawned();

    const explicit = create(engine, ambientOf(2), groupsLayout(6), { lazy: true, chunkSize: 1 });
    const loadingExplicit = explicit.load();
    await engine.advance(FRAME);
    const afterExplicitFrame = spawned() - ambientTotal;
    for (let frame = 0; frame < 5; frame += 1) await engine.advance(FRAME);
    await loadingExplicit;

    const onePass = create(engine, ambientOf(undefined), groupsLayout(6), { lazy: true });
    const before = spawned();
    await onePass.load();
    const onePassNow = spawned() - before;

    const noAmbient = create(engine, null, groupsLayout(6), { lazy: true });
    const beforeNone = spawned();
    await noAmbient.load();
    const noAmbientNow = spawned() - beforeNone;

    expect({
      afterAmbientFrame,
      ambientTotal,
      afterExplicitFrame,
      onePassNow,
      noAmbientNow,
    }).toEqual({
      afterAmbientFrame: 2,
      ambientTotal: 6,
      afterExplicitFrame: 1,
      onePassNow: 6,
      noAmbientNow: 6,
    });
  });

  it("ambient track gets the non-lazy load", async () => {
    const engine = await newEngine();
    const tracked: Promise<void>[] = [];
    const ambient = ambientOf(2, tracked);
    const layout = create(engine, ambient, groupsLayout(5));
    const lazy = create(engine, ambient, groupsLayout(5), { lazy: true });
    const settled = { value: false };
    void tracked[0]?.then(() => {
      settled.value = true;
    });
    const afterCreate = { tracked: tracked.length, settled: settled.value, active: layout.active };
    for (let frame = 0; frame < 3; frame += 1) await engine.advance(FRAME);
    await tracked[0];
    expect({
      afterCreate,
      settled: settled.value,
      active: layout.active,
      lazyActive: lazy.active,
    }).toEqual({
      afterCreate: { tracked: 1, settled: false, active: false },
      settled: true,
      active: true,
      lazyActive: false,
    });
  });

  it("ambient 0 and 1.5 throw INVALID_CHUNK_SIZE", async () => {
    const engine = await newEngine();
    const failures = [0, 1.5].map((size) => {
      const error = thrown(() => create(engine, ambientOf(size), groupsLayout(2), { lazy: true }));
      return error instanceof GwenError
        ? {
            code: error.code,
            mentionsSize: error.message.includes(
              `chunkSize must be a positive integer, received ${size}.`,
            ),
          }
        : error;
    });
    expect(failures).toEqual([
      { code: CoreErrorCodes.INVALID_CHUNK_SIZE, mentionsSize: true },
      { code: CoreErrorCodes.INVALID_CHUNK_SIZE, mentionsSize: true },
    ]);
    expect(layoutModule.layoutAmbient.current).toBeNull();
  });
});
