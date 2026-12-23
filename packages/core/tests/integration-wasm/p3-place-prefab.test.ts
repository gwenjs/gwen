/**
 * `placePrefab` spawns as a prefab does: `init` gets `options.props` and writes the rows and the
 * pose, and `at` / `rotation` beat `set.at`, field by field. A spawn that fails leaves no entity.
 * Real WASM, public API only.
 */
import { expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import { defineLayout, definePrefab, placePrefab, useLayout } from "../../src/actor/index";
import type { PlaceHandle, PrefabDefinition } from "../../src/actor/index";
import type { ComponentDef } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const Spot = defineComponent({
  name: "P3PrefabSpot",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});
const Life = defineComponent({
  name: "P3PrefabLife",
  schema: { hp: Types.f32 },
  defaults: { hp: 1 },
});
const Alien = defineComponent({ name: "P3PrefabAlien", schema: { v: Types.f32 } });

const Tile = definePrefab([Spot, Life], {
  init: (p: { x: number; y: number }, set) => {
    set(Spot, { x: p.x, y: p.y });
    set.at(p.x, p.y);
  },
});
const At = definePrefab([Life], { init: (_p: void, set) => set.at(1, 2, 0.5) });

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** A handle on a destroyed entity: the next entity takes its index, so it is a self-parent. */
function staleHandle(handle: RealEngineHandle): PlaceHandle<unknown> {
  const id = handle.engine.createEntity();
  handle.engine.destroyEntity(id);
  return { entityId: id, api: undefined, moveTo: () => {}, despawn: () => {} };
}

/** A lazy layout of `factory`, loaded in one pass or by chunks of `chunkSize`. */
function lazyLayout(
  handle: RealEngineHandle,
  factory: () => Record<string, PlaceHandle<unknown>>,
  options: { chunkSize?: number } = {},
) {
  const layout = defineLayout(factory);
  return handle.engine.run(() => useLayout(layout, { lazy: true, ...options }));
}

/** The local 2D node of `id`: `none` when it has no node. */
function node(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_local_x?.(idx)},${wasm.get_entity_local_y?.(idx)} r=${wasm.get_entity_local_rotation?.(idx)}`;
}

/** The two rows and the node of `id`. */
function read(handle: RealEngineHandle, id: EntityId) {
  return {
    spot: handle.engine.getComponent(id, Spot),
    life: handle.engine.getComponent(id, Life),
    node: node(handle, id),
  };
}

it("props pose, at wins", () =>
  withEngine(async (handle) => {
    const layout = lazyLayout(handle, () => ({
      a: placePrefab(Tile, { props: { x: 3, y: 4 } }),
      b: placePrefab(Tile, { props: { x: 3, y: 4 }, at: [8, 8] }),
    }));
    await layout.load();
    const { a, b } = layout.refs;
    if (a === undefined || b === undefined) throw new Error("missing ref");
    expect([node(handle, a.entityId), node(handle, b.entityId)]).toEqual(["3,4 r=0", "8,8 r=0"]);
  }));

it("fields win one by one", () =>
  withEngine(async (handle) => {
    const layout = lazyLayout(handle, () => ({
      at: placePrefab(At, { at: [9, 9] }),
      turned: placePrefab(At, { rotation: 1.5 }),
      origin: placePrefab(At, { at: [0, 0] }),
      level: placePrefab(At, { rotation: 0 }),
    }));
    await layout.load();
    const nodes = Object.values(layout.refs).map((ref) => node(handle, ref.entityId));
    expect(nodes).toEqual(["9,9 r=0.5", "1,2 r=1.5", "0,0 r=0.5", "1,2 r=0"]);
  }));

it("init writes the rows", () =>
  withEngine(async (handle) => {
    const Doubled = definePrefab([Spot, Life], {
      init: (p: { x: number; y: number; hp: number }, set) => {
        set(Spot, { x: p.x * 2, y: p.y });
      },
    });
    const layout = lazyLayout(handle, () => ({
      a: placePrefab(Doubled, { props: { x: 3, y: 4, hp: 9 } }),
    }));
    await layout.load();
    const { a } = layout.refs;
    if (a === undefined) throw new Error("missing ref");
    expect(read(handle, a.entityId)).toEqual({
      spot: { x: 6, y: 4 },
      life: { hp: 1 },
      node: "0,0 r=0",
    });
  }));

it("no init, defaults", () =>
  withEngine(async (handle) => {
    const Loose: PrefabDefinition<readonly ComponentDef[], unknown> = definePrefab([
      Spot,
      { def: Life, defaults: { hp: 5 } },
    ]);
    const layout = lazyLayout(handle, () => ({ a: placePrefab(Loose, { props: { hp: 9 } }) }));
    await layout.load();
    const { a } = layout.refs;
    if (a === undefined) throw new Error("missing ref");
    expect(read(handle, a.entityId)).toEqual({
      spot: { x: 0, y: 0 },
      life: { hp: 5 },
      node: "0,0 r=0",
    });
  }));

it("later chunk props", () =>
  withEngine(async (handle) => {
    const before = handle.engine.getStats().entityCount;
    const layout = lazyLayout(
      handle,
      () => ({
        a: placePrefab(Tile, { props: { x: 3, y: 4 } }),
        b: placePrefab(Tile, { props: { x: 5, y: 6 } }),
      }),
      { chunkSize: 1 },
    );
    const loaded = layout.load();
    for (let frame = 0; frame < 3; frame += 1) await handle.engine.advance(1 / 60);
    await loaded;
    const { b } = layout.refs;
    if (b === undefined) throw new Error("missing ref");
    const later = read(handle, b.entityId);
    await layout.dispose();
    expect([later, handle.engine.getStats().entityCount - before]).toEqual([
      { spot: { x: 5, y: 6 }, life: { hp: 1 }, node: "5,6 r=0" },
      0,
    ]);
  }));

it("init throws", () =>
  withEngine(async (handle) => {
    const failure = new Error("init of the tile failed");
    const Broken = definePrefab([Life], {
      init: (_p: void) => {
        throw failure;
      },
    });
    const layout = lazyLayout(handle, () => ({ a: placePrefab(At), b: placePrefab(Broken) }));
    const before = handle.engine.getStats().entityCount;
    const attempt = async () => {
      const outcome: unknown = await layout.load().then(
        () => "loaded",
        (error: unknown) => error,
      );
      return [outcome === failure, handle.engine.getStats().entityCount - before];
    };
    const first = await attempt();
    const second = await attempt();
    expect([first, second]).toEqual([
      [true, 0],
      [true, 0],
    ]);
  }));

it("refused parent", () =>
  withEngine(async (handle) => {
    const parent = staleHandle(handle);
    const before = handle.engine.getStats().entityCount;
    let code: string | undefined;
    const layout = lazyLayout(handle, () => {
      try {
        placePrefab(At, { parent });
      } catch (error) {
        code = error instanceof GwenError ? error.code : String(error);
      }
      return {};
    });
    await layout.load();
    expect([code, handle.engine.getStats().entityCount - before]).toEqual([
      "CORE:INVALID_PARENT",
      0,
    ]);
  }));

it("error names prefab", () =>
  withEngine(async (handle) => {
    const list: ComponentDef[] = [Life];
    const Foreign = definePrefab(list, {
      name: "p3-foreign",
      init: (_p: void, set) => {
        set(Alien, { v: 1 });
      },
    });
    const layout = lazyLayout(handle, () => ({ a: placePrefab(Foreign) }));
    const error: unknown = await layout.load().then(
      () => "loaded",
      (thrown: unknown) => thrown,
    );
    const got =
      error instanceof GwenError
        ? [error.code, error.message.includes('init of prefab "p3-foreign"')]
        : [error];
    expect(got).toEqual(["CORE:PREFAB_SET_UNKNOWN_COMPONENT", true]);
  }));
