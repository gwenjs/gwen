/**
 * A pool reuse runs the prefab `init` again and moves the 3D node to the pose of `set.at3d`,
 * before `onReset`. Real WASM, public API.
 */
import { uncheckedAt } from "@gwenjs/kit";
import { GwenError } from "@gwenjs/schema";
import type { TransformSample3D } from "@gwenjs/schema";
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { ActorDefinition } from "../../src/actor/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onRelease,
  onReset,
  useActorPool,
  useTransform3D,
} from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import type { CoreVariant } from "../../src/bridge/wasm-bridge-types.js";
import { measureAllocations } from "./allocation.js";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const IDENTITY = "q=0,0,0,1 s=1,1,1";

const Tag = defineComponent({ name: "P3Pool3dTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const HALF = { x: 0.5, y: 0.5, z: 0.5, w: 0.5 };
const PLACED = `7,8,9 ${IDENTITY}`;
const TURNED = "7,8,9 q=0.5,0.5,0.5,0.5 s=1,1,1";

interface Spot {
  x: number;
  y: number;
  z: number;
  q?: typeof HALF;
  fail?: boolean;
}

const ORIGIN: Spot = { x: 1, y: 2, z: 3 };
const NEXT: Spot = { x: 7, y: 8, z: 9 };
const TURN: Spot = { ...NEXT, q: HALF };

const Placed = definePrefab([Tag], {
  init: (p: Spot, set) => {
    set.at3d(p.x, p.y, p.z, p.q);
    if (p.fail) throw new Error("p3 pool 3d boom");
  },
});

const Maybe = definePrefab([Tag], {
  init: (p: { at?: Spot }, set) => {
    if (p.at) set.at3d(p.at.x, p.at.y, p.at.z);
  },
});

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine<T>(
  body: (handle: RealEngineHandle) => Promise<T>,
  options: { variant?: CoreVariant; maxEntities?: number; physicsHz?: number } = {},
): Promise<T> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64, ...options });
  try {
    await handle.advance(0, STEP);
    return await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Runs `run` and returns the thrown error as text, so that a test can assert it. */
function thrown(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
}

/** The world pose of the 3D node of `id`: `none` when it has no node. It adds nothing. */
function node3(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.transform3d_has?.(idx) !== true) return "none";
  const ptr = handle.bridge.allocSharedBuffer(40);
  const view = handle.engine.memory.view({
    name: "p3-pool-3d-node",
    type: "f32",
    ptr: () => ptr,
    length: () => 10,
  });
  try {
    wasm.transform3d_read_world?.(idx, ptr);
    const [x, y, z, qx, qy, qz, qw, sx, sy, sz] = view.array;
    return `${x},${y},${z} q=${qx},${qy},${qz},${qw} s=${sx},${sy},${sz}`;
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
  }
}

function text(w: TransformSample3D): string {
  return `${w.x},${w.y},${w.z} q=${w.qx},${w.qy},${w.qz},${w.qw} s=${w.scaleX},${w.scaleY},${w.scaleZ}`;
}

/** Installs `actor` and a pool of one on the engine of `handle`, and returns the pool handle. */
async function openPool<Props, API>(
  handle: RealEngineHandle,
  actor: ActorDefinition<Props, API>,
  pool = defineActorPool(actor, { size: 1 }),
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

/** A pool of one whose slot lived once at `1,2,3`, for `frames` frames, and is released. */
async function usedPool<API>(
  handle: RealEngineHandle,
  actor: ActorDefinition<Spot, API>,
  frames = 0,
  definition?: ReturnType<typeof defineActorPool<Spot, API>>,
) {
  const pool = await openPool(handle, actor, definition);
  const id = handle.engine.run(() => pool.acquire(ORIGIN));
  await handle.advance(frames, STEP);
  await endLife(handle, pool, id);
  return { pool, id };
}

/** One life per acquire on the one slot: what the last one threw, the ids seen, each node. */
async function lives(
  handle: RealEngineHandle,
  pool: { release(id: EntityId): void },
  acquires: readonly (() => EntityId)[],
): Promise<unknown[]> {
  const ids = new Set<EntityId>();
  const nodes: string[] = [];
  let error: string | undefined;
  for (const acquire of acquires) {
    let id: EntityId | undefined;
    error = thrown(() => {
      id = handle.engine.run(acquire);
    });
    if (id === undefined) break;
    ids.add(id);
    nodes.push(node3(handle, id));
    await endLife(handle, pool, id);
  }
  return [error, ids.size, ...nodes];
}

/** An actor of `Placed` whose `onReset` records what `useTransform3D().world` reads. */
function recording(name: string, seen: string[]) {
  return defineActor(name, Placed, () => {
    const t = useTransform3D();
    onReset(() => seen.push(text(t.world)));
  });
}

it("reuse moves the 3D node", () =>
  withEngine(async (handle) => {
    const A = defineActor("p3-pool3d-move", Placed, () => useTransform3D().setScale(4, 4, 4));
    const pool = await openPool(handle, A);
    const id = handle.engine.run(() => pool.acquire(ORIGIN));
    const first = node3(handle, id);
    await endLife(handle, pool, id);
    let again: EntityId | undefined;
    const error = thrown(() => {
      again = handle.engine.run(() => pool.acquire(TURN));
    });
    expect([first, error, again === id, node3(handle, id)]).toEqual([
      "1,2,3 q=0,0,0,1 s=4,4,4",
      undefined,
      true,
      TURNED,
    ]);
  }));

it("onReset reads the new 3D pose", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const { pool } = await usedPool(handle, recording("p3-pool3d-reset", seen));
    const error = thrown(() => handle.engine.run(() => pool.acquire(TURN)));
    expect([error, ...seen]).toEqual([undefined, TURNED]);
  }));

it("onReset during render reads the new 3D pose", () =>
  withEngine(
    async (handle) => {
      const seen: string[] = [];
      const { pool } = await usedPool(handle, recording("p3-pool3d-render", seen), 3);
      let error: string | undefined = "no render";
      let armed = true;
      handle.engine.hooks.hook("engine:render", () => {
        if (!armed) return;
        armed = false;
        error = thrown(() => pool.acquire(TURN));
      });
      await handle.advance(1, STEP);
      expect([error, ...seen]).toEqual([undefined, TURNED]);
    },
    { physicsHz: 60 },
  ));

it("renders after a 3D reuse read the new pose only", () =>
  withEngine(
    async (handle) => {
      const A = defineActor("p3-pool3d-frames", Placed, () => {});
      const { pool, id } = await usedPool(handle, A);
      const reader = handle.engine.inject("transform:3d");
      const ref = reader.track(id);
      const sample: TransformSample3D = {
        x: 0,
        y: 0,
        z: 0,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
      };
      // The history holds the previous life's pose before the reuse.
      await handle.advance(3, STEP);
      let error: string | undefined = "no update";
      let acquired = false;
      const seen: string[] = [];
      handle.engine.hooks.hook("engine:update", () => {
        if (acquired) return;
        acquired = true;
        error = thrown(() => pool.acquire(NEXT));
      });
      handle.engine.hooks.hook("engine:render", () => {
        if (acquired) seen.push(reader.read(ref, sample) ? text(sample) : "none");
      });
      // A display faster than the fixed step: some renders sit between two commits.
      await handle.advance(12, 1 / 144);
      expect([error, seen.length, ...new Set(seen)]).toEqual([undefined, 10, PLACED]);
    },
    { physicsHz: 60 },
  ));

it("third acquire resets rotation and scale", () =>
  withEngine(async (handle) => {
    const A = defineActor("p3-pool3d-third", Placed, () => {
      const t = useTransform3D();
      onRelease(() => t.setScale(4, 4, 4));
    });
    const pool = await openPool(handle, A);
    const spots = [ORIGIN, TURN, { x: 11, y: 12, z: 13 }];
    const acquires = spots.map((spot) => () => pool.acquire(spot));
    const seen = await lives(handle, pool, acquires);
    expect(seen).toEqual([undefined, 1, `1,2,3 ${IDENTITY}`, TURNED, `11,12,13 ${IDENTITY}`]);
  }));

it("3D reuse keeps the parent", () =>
  withEngine(async (handle) => {
    const A = defineActor("p3-pool3d-parent", Placed, () => {});
    const pool = await openPool(handle, A);
    const wasm = handle.bridge.engine();
    const parent = handle.engine.createEntity();
    wasm.transform3d_add?.(entityIndex(parent), 100, 200, 300, 0, 0, 0, 1, 1, 1, 1);
    const id = handle.engine.run(() => pool.acquire(ORIGIN));
    wasm.transform3d_set_parent?.(entityIndex(id), entityIndex(parent));
    await endLife(handle, pool, id);
    const error = thrown(() => handle.engine.run(() => pool.acquire(NEXT)));
    // The pose of `set.at3d` is local: the parent adds its own.
    expect([error, node3(handle, id)]).toEqual([undefined, `107,208,309 ${IDENTITY}`]);
  }));

it("reuse adds the first 3D node and keeps it", () =>
  withEngine(async (handle) => {
    const A = defineActor("p3-pool3d-first", Maybe, () => {});
    const pool = await openPool(handle, A);
    const acquires = [{}, { at: NEXT }, {}].map((props) => () => pool.acquire(props));
    const seen = await lives(handle, pool, acquires);
    expect(seen).toEqual([undefined, 1, "none", PLACED, PLACED]);
  }));

it("3D reuse in a chunk loop writes at once", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const { pool } = await usedPool(handle, recording("p3-pool3d-loop", seen));
    handle.engine.addComponent(handle.engine.createEntity(), Tag, { v: 0 });
    const query = handle.engine.run(() => useQuery([Tag]));
    let error: string | undefined = "no chunk";
    let insideLoop: string[] = [];
    for (const _chunk of query) {
      error = thrown(() => handle.engine.run(() => pool.acquire(TURN)));
      insideLoop = [...seen];
      break;
    }
    expect([error, ...insideLoop]).toEqual([undefined, TURNED]);
  }));

it("two engines reuse their own 3D node", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const A = defineActor("p3-pool3d-engines", Placed, () => {});
      const Def = defineActorPool(A, { size: 1 });
      const slots = [
        { handle: first, ...(await usedPool(first, A, 0, Def)) },
        { handle: second, ...(await usedPool(second, A, 0, Def)) },
      ];
      const error = thrown(() => {
        for (const [i, { handle, pool }] of slots.entries()) {
          handle.engine.run(() => pool.acquire({ x: 30 + i, y: 40 + i, z: 50 + i }));
        }
      });
      expect([error, ...slots.map(({ handle, id }) => node3(handle, id))]).toEqual([
        undefined,
        `30,40,50 ${IDENTITY}`,
        `31,41,51 ${IDENTITY}`,
      ]);
    }),
  ));

it("init throwing on reuse leaves the 3D node", () =>
  withEngine(async (handle) => {
    const A = defineActor("p3-pool3d-throw", Placed, () => {});
    const { pool, id } = await usedPool(handle, A);
    const error = thrown(() => handle.engine.run(() => pool.acquire({ ...NEXT, fail: true })));
    const left = node3(handle, id);
    let next: EntityId | undefined;
    const retry = thrown(() => {
      next = handle.engine.run(() => pool.acquire(NEXT));
    });
    expect([error, left, retry, next === id, node3(handle, id)]).toEqual([
      "Error: p3 pool 3d boom",
      `1,2,3 ${IDENTITY}`,
      undefined,
      true,
      PLACED,
    ]);
  }));

it("physics2d pool refuses at3d beside a light pool", () =>
  withEngine((light) =>
    withEngine(
      async (flat) => {
        const A = defineActor("p3-pool3d-flat", Maybe, () => {});
        const Def = defineActorPool(A, { size: 1 });
        const lit = await openPool(light, A, Def);
        const pool = await openPool(flat, A, Def);
        const at = { at: NEXT };
        const id = light.engine.run(() => lit.acquire({}));
        await endLife(light, lit, id);
        const moved = thrown(() => light.engine.run(() => lit.acquire(at)));
        const before = flat.engine.getStats().entityCount;
        const spawn = thrown(() => flat.engine.run(() => pool.acquire(at)));
        const made = flat.engine.getStats().entityCount - before;
        const kept = flat.engine.run(() => pool.acquire({}));
        await endLife(flat, pool, kept);
        const reuse = thrown(() => flat.engine.run(() => pool.acquire(at)));
        const { active, available } = pool.stats();

        expect([moved, node3(light, id), spawn, made, reuse, active, available]).toEqual([
          undefined,
          PLACED,
          "CORE:SPAWN_POSE_3D_UNAVAILABLE",
          0,
          "CORE:SPAWN_POSE_3D_UNAVAILABLE",
          0,
          1,
        ]);
      },
      { variant: "physics2d" },
    ),
  ));

const CYCLE = 10_000;

/**
 * Bytes one reuse of `prefab` allocates, over windows of 10000 acquires, 10000 releases and one
 * frame, minus an empty frame. `error` is what the first reuses threw.
 */
async function allocationPerReuse(name: string, prefab: typeof Placed, spot: Spot) {
  return withEngine(
    async (handle) => {
      const A = defineActor(name, prefab, () => {});
      await handle.engine.use(A._plugin);
      const Def = defineActorPool(A, { size: 2 * CYCLE });
      await handle.engine.use(Def.plugin);
      const pool = handle.engine.run(() => useActorPool(Def));
      const held: EntityId[] = [];
      const fill = (): void => {
        for (let i = 0; i < CYCLE; i += 1) held[i] = pool.acquire(spot);
      };
      const drop = (): void => {
        for (let i = 0; i < CYCLE; i += 1) pool.release(uncheckedAt(held, i));
      };
      fill();
      drop();
      await handle.advance(1, STEP);
      // The second fill takes released slots again.
      const error = thrown(() => {
        fill();
        drop();
      });
      if (error !== undefined) return { error, bytes: 0, node: "" };
      await handle.advance(1, STEP);
      const baseline = await measureAllocations(() => handle.advance(1, STEP), {
        warmup: 1,
        ops: CYCLE,
      });
      const measured = await measureAllocations(
        async () => {
          fill();
          drop();
          await handle.advance(1, STEP);
        },
        { warmup: 6, ops: CYCLE },
      );
      return {
        error,
        bytes: (measured.allocatedBytes - baseline.allocatedBytes) / CYCLE,
        node: node3(handle, uncheckedAt(held, 0)),
      };
    },
    { maxEntities: 32_768 },
  );
}

it("integer 3D reuse allocates nothing per acquire", async () => {
  const Integer = definePrefab([Tag], { init: (p: Spot, set) => set.at3d(p.x, p.y, p.z) });
  const run = await allocationPerReuse("p3-pool3d-alloc", Integer, NEXT);
  expect([run.error, run.node]).toEqual([undefined, PLACED]);
  expect(run.bytes).toBeLessThan(1);
});

it("fractional 3D reuse stays under its ceiling", async () => {
  const spot: Spot = { x: 7.5, y: 8.25, z: 9.1, q: HALF };
  const run = await allocationPerReuse("p3-pool3d-alloc-frac", Placed, spot);
  console.info(`fractional 3D reuse: ${run.bytes} bytes per acquire`);
  expect([run.error, run.node]).toEqual([
    undefined,
    `7.5,8.25,${Math.fround(9.1)} q=0.5,0.5,0.5,0.5 s=1,1,1`,
  ]);
  expect(run.bytes).toBeLessThan(65);
});
