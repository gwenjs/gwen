/** A pool reuse writes the place of `acquire` over the pose of `set.at3d`. Real WASM. */
import type { SpawnPlace } from "@gwenjs/schema";
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { ActorDefinition } from "../../src/actor/index";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Tag = defineComponent({ name: "P3Place3dTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
/** A quaternion that is not the identity, so a kept rotation shows. */
const HALF = { x: 0.5, y: 0.5, z: 0.5, w: 0.5 };
/** The quaternion of `place.rotation: 1`, to 4 decimals. */
const TURNED = [0, 0, Math.sin(0.5), Math.cos(0.5)].map((n) => Number(n.toFixed(4)));

const Solid = definePrefab([Tag], { init: (_: void, set) => set.at3d(1, 2, 3, HALF) });
/** Writes a 3D pose only when `solid` is true: a life without it holds no 3D node. */
const Maybe = definePrefab([Tag], {
  init: (p: { solid: boolean }, set) => {
    if (p.solid) set.at3d(1, 2, 3, HALF);
  },
});

async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Installs `actor` and a pool of one slot, and returns the pool handle. */
async function openPool<Props, API>(handle: RealEngineHandle, actor: ActorDefinition<Props, API>) {
  const pool = defineActorPool(actor, { size: 1 });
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

/** The world pose of the 3D node of `id`, to 4 decimals: `none` when it has no node. */
function node3(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.transform3d_has?.(idx) !== true) return "none";
  const ptr = handle.bridge.allocSharedBuffer(40);
  const at = { ptr: () => ptr, length: () => 10 };
  const view = handle.engine.memory.view({ name: "p3-place-3d", type: "f32", ...at });
  try {
    wasm.transform3d_read_world?.(idx, ptr);
    const v = Array.from(view.array, (n) => Number(n.toFixed(4)));
    return `${v.slice(0, 3)} q=${v.slice(3, 7)} s=${v.slice(7)}`;
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
  }
}

/** Whether `id` holds a 2D node. */
function flat(handle: RealEngineHandle, id: EntityId): boolean | undefined {
  return handle.bridge.engine().has_entity_transform?.(entityIndex(id));
}

it("reuse places over set.at3d", () =>
  withEngine(async (handle) => {
    const pool = await openPool(
      handle,
      defineActor("p3-place-3d", Solid, () => {}),
    );
    const id = pool.acquire();
    const cases: [SpawnPlace | undefined, string][] = [
      [{ at: [7, 8, 9] }, "7,8,9 q=0.5,0.5,0.5,0.5 s=1,1,1"],
      [{ at: [7, 8] }, "7,8,0 q=0.5,0.5,0.5,0.5 s=1,1,1"],
      [{ rotation: 1 }, `1,2,3 q=${TURNED} s=1,1,1`],
      [{ scale: 2 }, "1,2,3 q=0.5,0.5,0.5,0.5 s=2,2,2"],
      [{ scale: [2, 3] }, "1,2,3 q=0.5,0.5,0.5,0.5 s=2,3,1"],
      // No place, after the placed lives.
      [undefined, "1,2,3 q=0.5,0.5,0.5,0.5 s=1,1,1"],
    ];
    const seen: string[] = [];
    for (const [place] of cases) {
      await endLife(handle, pool, id);
      // The prefab has an `init`: the first argument is its props.
      pool.acquire(undefined, place);
      seen.push(node3(handle, id));
    }
    expect([seen, flat(handle, id)]).toEqual([cases.map(([, want]) => want), false]);
  }));

it("reuse adds the 3D node at the place", () =>
  withEngine(async (handle) => {
    const pool = await openPool(
      handle,
      defineActor("p3-place-3d-late", Maybe, () => {}),
    );
    const id = pool.acquire({ solid: false });
    const before = node3(handle, id);
    await endLife(handle, pool, id);
    const again = pool.acquire({ solid: true }, { at: [7, 8, 9], rotation: 1, scale: [2, 3] });
    expect([before, again === id, node3(handle, id), flat(handle, id)]).toEqual([
      "none",
      true,
      `7,8,9 q=${TURNED} s=2,3,1`,
      false,
    ]);
  }));
