/** `acquire` takes a `SpawnPlace` after the props, on a first life and on a reuse. Real WASM. */
import { expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { ActorDefinition } from "../../src/actor/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActor,
  useActorPool,
  useTransform,
} from "../../src/actor/index";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Tag = defineComponent({ name: "P3AcquireTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Plain = definePrefab([Tag]);
const At = definePrefab([Tag], { init: (_: void, set) => set.at(1, 2, 0.5) });

async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 512 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Installs `actor` and a pool of `size` on the engine of `handle`, and returns the pool handle. */
async function openPool<Props, API>(
  handle: RealEngineHandle,
  actor: ActorDefinition<Props, API>,
  size = 1,
  pool = defineActorPool(actor, { size }),
) {
  await handle.engine.use(actor._plugin);
  await handle.engine.use(pool.plugin);
  return handle.engine.run(() => useActorPool(pool));
}

/** Releases `id` and runs the frame that flushes the release. */
async function endLife(
  handle: RealEngineHandle,
  pool: { release(id: EntityId): void },
  id: EntityId,
): Promise<void> {
  pool.release(id);
  await handle.advance(1, STEP);
}

/** The local 2D node of `id`: `none` when it has no node. */
function node(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_local_x?.(idx)},${wasm.get_entity_local_y?.(idx)} r=${wasm.get_entity_local_rotation?.(idx)}`;
}

/** The world position of `id`, as of the last frame. */
function world(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  return `${wasm.get_entity_world_x?.(idx)},${wasm.get_entity_world_y?.(idx)}`;
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
}

/** A destroyed entity whose index is free. */
function deadParent(handle: RealEngineHandle): { entityId: EntityId } {
  const entityId = handle.engine.createEntity();
  handle.engine.destroyEntity(entityId);
  return { entityId };
}

it("both lives", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const Unit = defineActor("p3-acquire-lives", Plain, () => {
      const t = useTransform();
      seen.push(`factory ${t.worldRaw.x},${t.worldRaw.y}`);
      onReset(() => seen.push(`reset ${t.worldRaw.x},${t.worldRaw.y}`));
    });
    const Late = defineActor("p3-acquire-late-node", Plain, () => {});
    const pool = await openPool(handle, Unit);
    const late = await openPool(handle, Late);
    const id = pool.acquire({ at: [10, 20] });
    const bare = late.acquire();
    const before = node(handle, bare);
    await endLife(handle, pool, id);
    await endLife(handle, late, bare);
    const again = pool.acquire({ at: [30, 40] });
    const added = late.acquire({ at: [5, 6] });
    expect([
      again === id,
      seen,
      node(handle, id),
      before,
      added === bare,
      node(handle, bare),
    ]).toEqual([true, ["factory 10,20", "reset 30,40"], "30,40 r=0", "none", true, "5,6 r=0"]);
  }));

it("hook props", () =>
  withEngine(async (handle) => {
    const payloads: unknown[] = [];
    const resets: unknown[] = [];
    const swapped: unknown[] = [];
    const Void = defineActor("p3-acquire-void", Plain, () => {
      onReset((p) => resets.push(p));
    });
    const Loaded = defineActor("p3-acquire-loaded", Plain, (_: { hp: number }) => {
      onReset((p) => resets.push(p));
    });
    const voids = await openPool(handle, Void);
    const loaded = await openPool(handle, Loaded);
    voids.hooks.hook("pool:acquire", ({ props }) => void payloads.push(props));
    loaded.hooks.hook("pool:acquire", ({ props }) => void payloads.push(props));
    const id = voids.acquire({ at: [1, 2] });
    const other = loaded.acquire({ hp: 1 }, { at: [1, 2] });
    await endLife(handle, voids, id);
    await endLife(handle, loaded, other);
    voids.acquire({ at: [3, 4] });
    loaded.acquire({ hp: 2 }, { at: [3, 4] });
    // A hot swap exists in a dev build only: it runs the new factory with the last props.
    if (__GWEN_DEV__) {
      await hotReplaceActor(
        Void,
        defineActor("p3-acquire-void", Plain, (p?: unknown) => void swapped.push(p)),
      );
    }
    expect([payloads, resets, swapped]).toEqual([
      [undefined, { hp: 1 }, undefined, { hp: 2 }],
      [undefined, { hp: 2 }],
      __GWEN_DEV__ ? [undefined] : [],
    ]);
  }));

it("set.at", () =>
  withEngine(async (handle) => {
    const Posed = defineActor("p3-acquire-posed", At, () => {});
    const Free = defineActor("p3-acquire-free", Plain, () => {});
    const posed = await openPool(handle, Posed);
    const free = await openPool(handle, Free);
    const id = posed.acquire();
    const other = free.acquire({ at: [9, 9] });
    const nodes: string[] = [];
    for (const place of [{ at: [7, 8] as [number, number] }, { rotation: 1 }, undefined]) {
      await endLife(handle, posed, id);
      // An `init` takes the first argument as its props, as at a spawn.
      posed.acquire(undefined, place);
      nodes.push(node(handle, id));
    }
    await endLife(handle, free, other);
    free.acquire({ rotation: 1 });
    nodes.push(node(handle, other));
    expect(nodes).toEqual(["7,8 r=0.5", "1,2 r=1", "1,2 r=0.5", "0,0 r=1"]);
  }));

it("scale", () =>
  withEngine(async (handle) => {
    const Unit = defineActor("p3-acquire-scale", Plain, () => {});
    const Kid = defineActor("p3-acquire-scale-kid", Plain, () => {});
    await handle.engine.use(Kid._plugin);
    const pool = await openPool(handle, Unit);
    const id = pool.acquire({ at: [10, 10] });
    // A child at 1,1 reads the scale of its parent in its world position.
    const kid = handle.engine.run(() =>
      useActor(Kid).spawn({ at: [1, 1], parent: { entityId: id } }),
    );
    const seen: string[] = [];
    for (const scale of [[2, 3] as [number, number], 4, undefined]) {
      await endLife(handle, pool, id);
      pool.acquire(scale === undefined ? { at: [10, 10] } : { at: [10, 10], scale });
      await handle.advance(1, STEP);
      seen.push(world(handle, kid));
    }
    expect(seen).toEqual(["12,13", "14,14", "11,11"]);
  }));

it("lone arg", () =>
  withEngine(async (handle) => {
    const got: unknown[] = [];
    const Void = defineActor("p3-acquire-lone", Plain, () => {});
    const Taking = defineActor("p3-acquire-taking", Plain, (p: { at: [number, number] }) => {
      got.push(p);
      onReset((next) => got.push(next));
    });
    const voids = await openPool(handle, Void);
    const taking = await openPool(handle, Taking);
    const id = voids.acquire({ at: [3, 4] });
    const other = taking.acquire({ at: [3, 4] });
    const nodes = [node(handle, id), node(handle, other)];
    await endLife(handle, voids, id);
    await endLife(handle, taking, other);
    voids.acquire({ at: [5, 6] });
    taking.acquire({ at: [5, 6] });
    expect([...nodes, node(handle, id), node(handle, other), got]).toEqual([
      "3,4 r=0",
      "none",
      "5,6 r=0",
      "none",
      [{ at: [3, 4] }, { at: [5, 6] }],
    ]);
  }));

it("no placer", () =>
  withEngine(async (handle) => {
    const Unit = defineActor("p3-acquire-copy", Plain, () => {});
    // A copy of the plugin has no placer: it is placed after its spawn.
    const copy = { ...Unit, _plugin: { ...Unit._plugin } };
    const pool = await openPool(handle, copy, 2);
    const id = pool.acquire({ at: [3, 4] });
    const nodes = [node(handle, id)];
    await endLife(handle, pool, id);
    pool.acquire({ at: [5, 6] });
    nodes.push(node(handle, id));
    const parent = deadParent(handle);
    const count = (): unknown[] => [
      handle.engine.getStats().entityCount,
      Unit._instances.size,
      pool.stats(),
    ];
    const before = JSON.stringify(count());
    const code = codeOf(() => pool.acquire({ parent }));
    expect([nodes, code, JSON.stringify(count()) === before]).toEqual([
      ["3,4 r=0", "5,6 r=0"],
      "CORE:INVALID_PARENT",
      true,
    ]);
  }));

it("100 acquires", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const Bullet = defineActor("p3-acquire-bullet", Plain, () => {});
      const Pool = defineActorPool(Bullet, { size: 100 });
      const one = await openPool(first, Bullet, 100, Pool);
      const two = await openPool(second, Bullet, 100, Pool);
      const at: [number, number] = [0, 0];
      const place = { at };
      const seen: string[][] = [];
      for (const from of [0, 100]) {
        const ids: EntityId[] = [];
        const others: EntityId[] = [];
        for (let i = 0; i < 100; i += 1) {
          at[0] = from + i;
          ids.push(one.acquire(place));
          others.push(two.acquire(place));
        }
        seen.push(
          ids.map((id) => node(first, id)),
          others.map((id) => node(second, id)),
        );
        for (const id of ids) one.release(id);
        for (const id of others) two.release(id);
        await first.advance(1, STEP);
        await second.advance(1, STEP);
      }
      const row = (from: number): string[] =>
        Array.from({ length: 100 }, (_, i) => `${from + i},0 r=0`);
      expect(seen).toEqual([row(0), row(0), row(100), row(100)]);
    }),
  ));
