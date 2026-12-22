/**
 * The place pose of `placeActor` and `useChildren().add` is written before the actor factory. A
 * place field beats the `set.at` pose of `init`. A stale parent handle fails at the call, in an
 * open chunk loop too. Real WASM, public API only.
 */
import { expect, it, vi } from "vitest";
import { GwenError } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import {
  defineActor,
  defineLayout,
  definePrefab,
  placeActor,
  useChildren,
  useEntityId,
  useLayout,
  useTransform,
  useTransform3D,
} from "../../src/actor/index";
import type { ChildrenHandle, PlaceHandle } from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const Tag = defineComponent({ name: "P3PlaceTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Bare = definePrefab([Tag]);
const At = definePrefab([Tag], { init: (_p: void, set) => set.at(1, 2, 0.5) });
const At3d = definePrefab([Tag], { init: (_p: void, set) => set.at3d(1, 2, 3) });
const Root = definePrefab([Tag], { init: (_p: void, set) => set.at(10, 20) });

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** A handle on the entity `id`, to use it as a parent. */
function handleOf(id: EntityId): PlaceHandle<unknown> {
  return { entityId: id, api: undefined, moveTo: () => {}, despawn: () => {} };
}

/** A handle on a destroyed entity: the next entity takes its index, so it is a self-parent. */
function staleHandle(handle: RealEngineHandle): PlaceHandle<unknown> {
  const id = handle.engine.createEntity();
  handle.engine.destroyEntity(id);
  return handleOf(id);
}

/** The code of a typed error, else its text. */
const codeFrom = (error: unknown): string =>
  error instanceof GwenError ? error.code : String(error);

/** The code of what `run` throws, the text of an untyped error, or `undefined`. */
function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return codeFrom(error);
  }
}

/**
 * Add a child under a stale parent in an open chunk loop, the `add` run by `call`. Returns the
 * error at the call, the error of the loop end, the entities and children left, and the factory runs.
 */
async function addInLoop(handle: RealEngineHandle, call: (add: () => unknown) => unknown) {
  const kept: ChildrenHandle[] = [];
  let factories = 0;
  const Owner = defineActor("p3-place-owner", Bare, () => {
    kept.push(useChildren());
  });
  const Child = defineActor("p3-place-child", Bare, () => {
    factories += 1;
  });
  await handle.engine.use(Owner._plugin);
  await handle.engine.use(Child._plugin);
  handle.engine.run(() => Owner._plugin.spawn());
  const [children] = kept;
  if (children === undefined) throw new Error("the owner has no children handle");
  const query = handle.engine.run(() => useQuery([Tag]));
  const parent = staleHandle(handle);
  const before = handle.engine.getStats().entityCount;
  let atCall: string | undefined;
  const atEnd = codeOf(() => {
    for (const _chunk of query) {
      atCall = codeOf(() => call(() => children.add(Child, { parent })));
      break;
    }
  });
  const left = handle.engine.getStats().entityCount - before;
  return [atCall, atEnd, left, children.all.size, factories];
}

const REFUSED_AT_CALL = ["CORE:INVALID_PARENT", undefined, 0, 0, 0];

it("stale loop", () =>
  withEngine(async (handle) => {
    const got = await addInLoop(handle, (add) => handle.engine.run(add));
    expect(got).toEqual(REFUSED_AT_CALL);
  }));

it("stale loop with no current engine", () =>
  withEngine(async (handle) => {
    const got = await addInLoop(handle, (add) => add());
    expect(got).toEqual(REFUSED_AT_CALL);
  }));

/** The local 2D node of `id`: `none` when it has no node. */
function node(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_local_x?.(idx)},${wasm.get_entity_local_y?.(idx)} r=${wasm.get_entity_local_rotation?.(idx)}`;
}

/** An installed actor of `prefab` that records the node its factory finds, and its id. */
async function recorder(handle: RealEngineHandle, name: string, prefab: typeof Bare) {
  const seen: string[] = [];
  const ids: EntityId[] = [];
  const actor = defineActor(name, prefab, () => {
    ids.push(useEntityId());
    seen.push(node(handle, useEntityId()));
  });
  await handle.engine.use(actor._plugin);
  return { actor, seen, ids };
}

/** Spawn an actor at `10,20` and return its `useChildren()` handle. */
async function owner(handle: RealEngineHandle) {
  const kept: ChildrenHandle[] = [];
  const Owner = defineActor("p3-place-root", Root, () => {
    kept.push(useChildren());
  });
  await handle.engine.use(Owner._plugin);
  const id = handle.engine.run(() => Owner._plugin.spawn());
  const [children] = kept;
  if (children === undefined) throw new Error("the owner has no children handle");
  return { children, id };
}

/** Load a layout of `factory`, in one pass or by chunks of `chunkSize`. */
function load(
  handle: RealEngineHandle,
  factory: () => Record<string, PlaceHandle<unknown>>,
  options: { chunkSize?: number } = {},
): Promise<void> {
  const layout = defineLayout(factory);
  return handle.engine.run(() => useLayout(layout, { lazy: true, ...options })).load();
}

it("set.at stands", () =>
  withEngine(async (handle) => {
    const posed = await recorder(handle, "p3-place-stands", At);
    const bare = await recorder(handle, "p3-place-origin", Bare);
    await load(handle, () => ({ a: placeActor(posed.actor), b: placeActor(bare.actor) }));
    const nodes = [...posed.ids, ...bare.ids].map((id) => node(handle, id));
    const wanted = ["1,2 r=0.5", "0,0 r=0"];
    expect([...posed.seen, ...bare.seen, ...nodes]).toEqual([...wanted, ...wanted]);
  }));

it("fields win", () =>
  withEngine(async (handle) => {
    const { actor, seen } = await recorder(handle, "p3-place-fields", At);
    await load(handle, () => ({
      at: placeActor(actor, { at: [9, 9] }),
      turned: placeActor(actor, { rotation: 1.5 }),
      scaled: placeActor(actor, { scale: 2 }),
      zero: placeActor(actor, { at: [0, 0], rotation: 0 }),
    }));
    expect(seen).toEqual(["9,9 r=0.5", "1,2 r=1.5", "1,2 r=0.5", "0,0 r=0"]);
  }));

it("child first", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const Child = defineActor("p3-place-local", Bare, () => {
      const t = useTransform();
      seen.push(`${node(handle, useEntityId())} parented=${t.hasParent}`);
    });
    await handle.engine.use(Child._plugin);
    const { children, id } = await owner(handle);
    const parent = handleOf(id);
    const child = handle.engine.run(() => children.add(Child, { at: [5, 0], scale: 2, parent }));
    const grand = handle.engine.run(() => children.add(Child, { at: [1, 0], parent: child }));
    await handle.advance(1, 1 / 60);
    const wasm = handle.bridge.engine();
    const world = [child, grand].map((h) => {
      const idx = entityIndex(h.entityId);
      return `${wasm.get_entity_world_x?.(idx)},${wasm.get_entity_world_y?.(idx)}`;
    });
    // The grandchild reads the scale of the child: 10 + 5 + 2 * 1.
    expect([...seen, ...world]).toEqual([
      "5,0 r=0 parented=true",
      "1,0 r=0 parented=true",
      "15,20",
      "17,20",
    ]);
  }));

it("two children", () =>
  withEngine(async (handle) => {
    const { actor, seen } = await recorder(handle, "p3-place-two", Bare);
    const { children } = await owner(handle);
    handle.engine.run(() => {
      children.add(actor, { at: [1, 0] });
      children.add(actor, { at: [2, 0] });
      children.add(actor);
    });
    expect(seen).toEqual(["1,0 r=0", "2,0 r=0", "none"]);
  }));

it("queued pose", () =>
  withEngine(async (handle) => {
    const { actor, seen } = await recorder(handle, "p3-place-loop", At);
    const { children } = await owner(handle);
    const query = handle.engine.run(() => useQuery([Tag]));
    let inside = -1;
    for (const _chunk of query) {
      handle.engine.run(() => {
        children.add(actor, { at: [7, 8] });
        children.add(actor, { rotation: 1.5 });
      });
      inside = seen.length;
      break;
    }
    expect([inside, ...seen]).toEqual([0, "7,8 r=0.5", "1,2 r=1.5"]);
  }));

it("later chunk", () =>
  withEngine(async (handle) => {
    const { actor, seen } = await recorder(handle, "p3-place-chunked", At);
    const loaded = load(
      handle,
      () => ({ a: placeActor(actor, { at: [3, 4] }), b: placeActor(actor, { at: [5, 6] }) }),
      { chunkSize: 1 },
    );
    for (let frame = 0; frame < 3; frame += 1) await handle.engine.advance(1 / 60);
    await loaded;
    expect(seen).toEqual(["3,4 r=0.5", "5,6 r=0.5"]);
  }));

it("refused parent", () =>
  withEngine(async (handle) => {
    const { actor, seen } = await recorder(handle, "p3-place-stale", Bare);
    const { children } = await owner(handle);
    const parent = staleHandle(handle);
    const before = handle.engine.getStats().entityCount;
    const added = codeOf(() => handle.engine.run(() => children.add(actor, { parent })));
    const placed = await load(handle, () => ({ a: placeActor(actor, { parent }) })).then(
      () => undefined,
      codeFrom,
    );
    const left = handle.engine.getStats().entityCount - before;
    // No factory ran, so none registered an `onDestroy`.
    expect([added, placed, left, children.all.size, seen]).toEqual([
      "CORE:INVALID_PARENT",
      "CORE:INVALID_PARENT",
      0,
      0,
      [],
    ]);
  }));

it("at3d place writes one 3D node", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const A = defineActor("p3-place-3d", At3d, () => {
      const flat = node(handle, useEntityId());
      const { x, y, z } = useTransform3D().world;
      seen.push(`${x},${y},${z} 2d=${flat}`);
    });
    await handle.engine.use(A._plugin);
    await load(handle, () => ({
      at: placeActor(A, { at: [7, 8] }),
      turned: placeActor(A, { rotation: 1.5 }),
    }));
    // The place writes the 3D node: `at` beats the pose, and there is no 2D node.
    expect(seen).toEqual(["7,8,0 2d=none", "1,2,3 2d=none"]);
  }));

it("copied plugin", () =>
  withEngine(async (handle) => {
    const { actor, seen, ids } = await recorder(handle, "p3-place-copy", At);
    // A copy of the plugin has no placer: it is placed after its spawn.
    const copy = { ...actor, _plugin: { ...actor._plugin } };
    const { children } = await owner(handle);
    await load(handle, () => ({
      a: placeActor(actor, { at: [3, 4] }),
      b: placeActor(copy, { at: [4, 4] }),
    }));
    handle.engine.run(() => {
      children.add(actor, { at: [5, 5] });
      children.add(copy, { at: [6, 6] });
    });
    const nodes = ids.map((id) => node(handle, id));
    const before = handle.engine.getStats().entityCount;
    // A stale parent: the copy runs its factory, then the rollback despawns it.
    const placed = await load(handle, () => ({
      c: placeActor(copy, { parent: staleHandle(handle) }),
    })).then(() => undefined, codeFrom);
    const parent = staleHandle(handle);
    const added = codeOf(() => handle.engine.run(() => children.add(copy, { parent })));
    const left = handle.engine.getStats().entityCount - before;
    expect([seen.slice(0, 4), nodes, placed, added, left, seen.length]).toEqual([
      ["3,4 r=0.5", "1,2 r=0.5", "5,5 r=0.5", "1,2 r=0.5"],
      ["3,4 r=0.5", "4,4 r=0", "5,5 r=0.5", "6,6 r=0"],
      "CORE:INVALID_PARENT",
      "CORE:INVALID_PARENT",
      0,
      6,
    ]);
  }));

it("PREFAB_INIT off", async () => {
  vi.stubGlobal("__GWEN_PREFAB_INIT__", false);
  vi.resetModules();
  try {
    // Fresh modules: the flag is read once, when `define-prefab` loads.
    const actors = await import("../../src/actor/index");
    const harness = await import("./harness.js");
    const handle = await harness.createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const prefab = actors.definePrefab([], { init: (_p: void, set) => set.at(1, 2, 0.5) });
      const seen: string[] = [];
      const A = actors.defineActor("p3-place-off", prefab, () => {
        seen.push(node(handle, actors.useEntityId()));
      });
      await handle.engine.use(A._plugin);
      const layout = actors.defineLayout(() => ({ a: actors.placeActor(A, { at: [9, 9] }) }));
      await handle.engine.run(() => actors.useLayout(layout, { lazy: true })).load();
      // Rotation 0, not the 0.5 of `set.at`: the flag is off.
      expect(seen).toEqual(["9,9 r=0"]);
    } finally {
      await handle.dispose();
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
