/**
 * A pool slot taken again with no pose starts at the origin, unrotated, in 2D and 3D, before
 * `onReset`. The local 3D scale stays. Real WASM, public API only.
 */
import { expect, it, vi } from "vitest";
import type { SpawnPlace, TransformSample2D, TransformSample3D } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import * as A from "../../src/actor/index";
import type { ActorDefinition } from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const AT_ORIGIN = "0,0 r=0";
const AT_ORIGIN_3D = "0,0,0 q=0,0,0,1 s=4,4,4";
const MOVED = "300,300 r=1.2";
const MOVED_3D = "300,300,300 q=0.5,0.5,0.5,0.5 s=4,4,4";

const Tag = defineComponent({ name: "P3fResetTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Bare = A.definePrefab([Tag]);
const Poseless = A.definePrefab([Tag], { init: (_p: void, set) => set(Tag, { v: 1 }) });
const Posed = A.definePrefab([Tag], {
  init: (p: { at?: readonly [number, number] }, set) => {
    if (p.at) set.at(p.at[0], p.at[1]);
  },
});

/** Which nodes a factory holds. */
type Nodes = "2d" | "3d" | "both" | "none";
/** What moves the nodes of each id. A factory runs once per slot. */
type Moves = Map<EntityId, () => void>;
type Composables = Pick<typeof A, "useTransform" | "useTransform3D" | "useEntityId">;

/** The body of a factory: takes the nodes of `nodes` and records how to move them. */
function equip(nodes: Nodes, moves: Moves, lib: Composables = A) {
  const flat = nodes === "2d" || nodes === "both" ? lib.useTransform() : undefined;
  const deep = nodes === "3d" || nodes === "both" ? lib.useTransform3D() : undefined;
  moves.set(lib.useEntityId(), () => {
    flat?.setPosition(300, 300);
    flat?.rotateTo(1.2);
    deep?.setPosition(300, 300, 300);
    deep?.setRotation(0.5, 0.5, 0.5, 0.5);
    deep?.setScale(4, 4, 4);
  });
  return { flat, deep };
}

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  // A fixed rate: the readers have a history to read.
  const handle = await createRealEngine({ variant: "light", maxEntities: 64, physicsHz: 60 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

async function openPool<Props, API>(
  handle: RealEngineHandle,
  actor: ActorDefinition<Props, API>,
  pool = A.defineActorPool(actor, { size: 1 }),
) {
  await handle.engine.use(actor._plugin);
  await handle.engine.use(pool.plugin);
  return handle.engine.run(() => A.useActorPool(pool));
}

type Releasing = { release(id: EntityId): void };

/** Moves the nodes of `id`, runs a frame, releases it and runs the frame that flushes. */
async function endLife(handle: RealEngineHandle, pool: Releasing, moves: Moves, id: EntityId) {
  moves.get(id)?.();
  await handle.advance(1, STEP);
  pool.release(id);
  await handle.advance(1, STEP);
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

function text2(w: { x: number; y: number; rotation: number }): string {
  return `${round(w.x)},${round(w.y)} r=${round(w.rotation)}`;
}

function text3(w: TransformSample3D): string {
  const q = [w.qx, w.qy, w.qz, w.qw].map(round);
  const s = [w.scaleX, w.scaleY, w.scaleZ].map(round);
  return `${round(w.x)},${round(w.y)},${round(w.z)} q=${q} s=${s}`;
}

/** What `transform:2d` reads for `id` at each call. */
function reader2(handle: RealEngineHandle, id: EntityId): () => string {
  const reader = handle.engine.inject("transform:2d");
  const ref = reader.track(id);
  const out: TransformSample2D = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  return () => (reader.read(ref, out) ? text2(out) : "none");
}

/** What `transform:3d` reads for `id` at each call. */
function reader3(handle: RealEngineHandle, id: EntityId): () => string {
  const reader = handle.engine.inject("transform:3d");
  const ref = reader.track(id);
  const out = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 };
  return () => (reader.read(ref, out) ? text3(out) : "none");
}

/** The world pose of each node of `id` in WASM, `none` for a node it has not. It adds nothing. */
function nodes(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  const flat =
    wasm.has_entity_transform?.(idx) === true
      ? `${round(wasm.get_entity_world_x?.(idx) ?? NaN)},${round(wasm.get_entity_world_y?.(idx) ?? NaN)} r=${round(wasm.get_entity_world_rotation?.(idx) ?? NaN)}`
      : "none";
  if (wasm.transform3d_has?.(idx) !== true) return `${flat} | none`;
  const ptr = handle.bridge.allocSharedBuffer(40);
  const view = handle.engine.memory.view({
    name: "p3f-reset-node",
    type: "f32",
    ptr: () => ptr,
    length: () => 10,
  });
  try {
    wasm.transform3d_read_world?.(idx, ptr);
    const v = Array.from(view.array, round);
    return `${flat} | ${v.slice(0, 3)} q=${v.slice(3, 7)} s=${v.slice(7)}`;
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
  }
}

/** Two lives of the pool of one `pool`, the second with no pose, each read by `read`. */
async function poselessReuse(
  handle: RealEngineHandle,
  pool: Releasing & { acquire(): EntityId },
  moves: Moves,
  read: (handle: RealEngineHandle, id: EntityId) => () => string,
) {
  const id = pool.acquire();
  const pose = read(handle, id);
  moves.get(id)?.();
  await handle.advance(1, STEP);
  const moved = pose();
  pool.release(id);
  await handle.advance(1, STEP);
  const reused = pool.acquire() === id;
  await handle.advance(1, STEP);
  return { reused, moved, after: pose() };
}

it("2D poseless reuse starts at 0,0", () =>
  withEngine(async (handle) => {
    const moves: Moves = new Map();
    const NoInit = A.defineActor("p3f-reset-2d-bare", Bare, () => void equip("2d", moves));
    const NoAt = A.defineActor("p3f-reset-2d-no-at", Poseless, () => void equip("2d", moves));
    const noInit = await poselessReuse(handle, await openPool(handle, NoInit), moves, reader2);
    const noAt = await poselessReuse(handle, await openPool(handle, NoAt), moves, reader2);
    const reset = { reused: true, moved: MOVED, after: AT_ORIGIN };
    expect({ noInit, noAt }).toEqual({ noInit: reset, noAt: reset });
  }));

it("3D poseless reuse starts at origin", () =>
  withEngine(async (handle) => {
    const moves: Moves = new Map();
    const NoInit = A.defineActor("p3f-reset-3d-bare", Bare, () => void equip("3d", moves));
    const NoAt = A.defineActor("p3f-reset-3d-no-at", Poseless, () => void equip("3d", moves));
    const noInit = await poselessReuse(handle, await openPool(handle, NoInit), moves, reader3);
    const noAt = await poselessReuse(handle, await openPool(handle, NoAt), moves, reader3);
    const reset = { reused: true, moved: MOVED_3D, after: AT_ORIGIN_3D };
    expect({ noInit, noAt }).toEqual({ noInit: reset, noAt: reset });
  }));

it("poseless reuse adds no node", () =>
  withEngine(async (handle) => {
    const moves: Moves = new Map();
    const read = (of: RealEngineHandle, id: EntityId) => () => nodes(of, id);
    const seen: string[] = [];
    for (const held of ["none", "2d", "3d"] as const) {
      const Actor = A.defineActor(`p3f-reset-add-${held}`, Bare, () => void equip(held, moves));
      seen.push((await poselessReuse(handle, await openPool(handle, Actor), moves, read)).after);
    }
    expect(seen).toEqual(["none | none", `${AT_ORIGIN} | none`, `none | ${AT_ORIGIN_3D}`]);
  }));

it("onReset reads the reset pose, its move renders", () =>
  withEngine(async (handle) => {
    const moves: Moves = new Map();
    const seen: string[] = [];
    const Actor = A.defineActor("p3f-reset-onreset", Bare, () => {
      const { flat, deep } = equip("both", moves);
      A.onReset(() => {
        if (!flat || !deep) return;
        seen.push(`${text2(flat.worldRaw)} | ${text3(deep.world)}`);
        flat.setPosition(5, 6);
        deep.setPosition(7, 8, 9);
      });
    });
    const pool = await openPool(handle, Actor);
    const id = pool.acquire();
    const flat = reader2(handle, id);
    const deep = reader3(handle, id);
    await endLife(handle, pool, moves, id);
    pool.acquire();
    await handle.advance(1, STEP);
    expect([...seen, `${flat()} | ${deep()}`]).toEqual([
      `${AT_ORIGIN} | ${AT_ORIGIN_3D}`,
      "5,6 r=0 | 7,8,9 q=0,0,0,1 s=4,4,4",
    ]);
  }));

it("renders after a poseless reuse are at the origin", () =>
  withEngine(async (handle) => {
    const moves: Moves = new Map();
    const Actor = A.defineActor("p3f-reset-frames", Bare, () => void equip("both", moves));
    const pool = await openPool(handle, Actor);
    const id = pool.acquire();
    const flat = reader2(handle, id);
    const deep = reader3(handle, id);
    await endLife(handle, pool, moves, id);
    // The history holds the previous life's pose before the reuse.
    await handle.advance(3, STEP);
    let acquired = false;
    const seen: string[] = [];
    handle.engine.hooks.hook("engine:update", () => {
      if (acquired) return;
      acquired = true;
      pool.acquire();
    });
    handle.engine.hooks.hook("engine:render", () => {
      if (acquired) seen.push(`${flat()} | ${deep()}`);
    });
    // A display faster than the fixed step: some renders sit between two commits.
    await handle.advance(12, 1 / 144);
    expect([seen.length, ...new Set(seen)]).toEqual([10, `${AT_ORIGIN} | ${AT_ORIGIN_3D}`]);
  }));

it("poseless place resets the 3D node", () =>
  withEngine(async (handle) => {
    const moves: Moves = new Map();
    const Anchor = A.defineActor("p3f-reset-anchor", Bare, () => {});
    await handle.engine.use(Anchor._plugin);
    const parent = {
      entityId: handle.engine.run(() => A.useActor(Anchor).spawn({ at: [100, 100] })),
    };
    /** A second life at `place` of a pool of one that holds `held`. */
    const placed = async (name: string, held: Nodes, place: SpawnPlace): Promise<string> => {
      const Actor = A.defineActor(`p3f-reset-place-${name}`, Bare, () => void equip(held, moves));
      const pool = await openPool(handle, Actor);
      const id = pool.acquire();
      await endLife(handle, pool, moves, id);
      pool.acquire(place);
      await handle.advance(1, STEP);
      return nodes(handle, id);
    };
    const scale = await placed("scale", "both", { scale: 2 });
    const under = await placed("parent", "both", { parent });
    const bare = await placed("bare", "none", { scale: 2 });
    const only3d = await placed("only-3d", "3d", { scale: 2 });
    // A place `at` or `rotation`, and `set.at`, pose the 2D node only: the 3D node is reset too.
    const turned = await placed("rotation", "both", { rotation: 0.5 });
    const at = await placed("at", "both", { at: [7, 8] });
    const SetAt = A.defineActor("p3f-reset-set-at", Posed, () => void equip("both", moves));
    const pool = await openPool(handle, SetAt);
    const id = pool.acquire({});
    await endLife(handle, pool, moves, id);
    pool.acquire({ at: [1, 2] });
    await handle.advance(1, STEP);
    const setAt = nodes(handle, id);

    expect({ scale, under, bare, only3d, turned, at, setAt }).toEqual({
      scale: `${AT_ORIGIN} | ${AT_ORIGIN_3D}`,
      under: `100,100 r=0 | ${AT_ORIGIN_3D}`,
      bare: `${AT_ORIGIN} | none`,
      only3d: `${AT_ORIGIN} | ${AT_ORIGIN_3D}`,
      turned: `0,0 r=0.5 | ${AT_ORIGIN_3D}`,
      at: `7,8 r=0 | ${AT_ORIGIN_3D}`,
      setAt: `1,2 r=0 | ${AT_ORIGIN_3D}`,
    });
  }));

it("two engines, third life reset", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const moves: Moves = new Map();
      const Actor = A.defineActor("p3f-reset-engines", Bare, () => void equip("both", moves));
      const Def = A.defineActorPool(Actor, { size: 1 });
      // Each engine gives the same id: its move is taken before the next engine replaces it.
      const open = async (handle: RealEngineHandle) => {
        const pool = await openPool(handle, Actor, Def);
        const id = pool.acquire();
        const move = moves.get(id);
        const life = async (): Promise<string> => {
          move?.();
          await handle.advance(1, STEP);
          pool.release(id);
          await handle.advance(1, STEP);
          pool.acquire();
          await handle.advance(1, STEP);
          return nodes(handle, id);
        };
        return { id, move, life };
      };
      const one = await open(first);
      const two = await open(second);
      two.move?.();
      await second.advance(1, STEP);

      const secondLife = await one.life();
      const thirdLife = await one.life();
      const untouched = nodes(second, two.id);
      const other = await two.life();
      const reset = `${AT_ORIGIN} | ${AT_ORIGIN_3D}`;
      expect({ secondLife, thirdLife, untouched, other }).toEqual({
        secondLife: reset,
        thirdLife: reset,
        untouched: `${MOVED} | ${MOVED_3D}`,
        other: reset,
      });
    }),
  ));

it("PREFAB_INIT off resets on reuse", async () => {
  vi.stubGlobal("__GWEN_PREFAB_INIT__", false);
  vi.resetModules();
  try {
    // Fresh modules: the flag is read once, when `define-prefab` loads.
    const actors = await import("../../src/actor/index");
    const schema = await import("../../src/schema");
    const harness = await import("./harness.js");
    const handle = await harness.createRealEngine({
      variant: "light",
      maxEntities: 64,
      physicsHz: 60,
    });
    try {
      const Row = schema.defineComponent({
        name: "P3fResetOffTag",
        schema: { v: schema.Types.f32 },
        defaults: { v: 0 },
      });
      const prefab = actors.definePrefab([Row], {
        init: (_p: void, set) => set.at(1, 2, 0.5),
      });
      const moves: Moves = new Map();
      const Actor = actors.defineActor("p3f-reset-off", prefab, () => {
        equip("both", moves, actors);
      });
      await handle.engine.use(Actor._plugin);
      const Def = actors.defineActorPool(Actor, { size: 1 });
      await handle.engine.use(Def.plugin);
      const pool = handle.engine.run(() => actors.useActorPool(Def));
      const id = pool.acquire();
      await endLife(handle, pool, moves, id);
      pool.acquire();
      await handle.advance(1, STEP);
      expect(nodes(handle, id)).toBe(`${AT_ORIGIN} | ${AT_ORIGIN_3D}`);
    } finally {
      await handle.dispose();
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
