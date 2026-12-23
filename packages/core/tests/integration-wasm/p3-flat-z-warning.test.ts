/** A non-zero `z` of a place written on a 2D node: one dev warning. Real WASM, public API only. */
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import {
  defineActor,
  defineActorPool,
  defineLayout,
  definePrefab,
  placeActor,
  placeGroup,
  placePrefab,
  useActor,
  useActorPool,
  useChildren,
  useLayout,
  usePrefab,
} from "../../src/actor/index";
import type { ActorDefinition, ChildrenHandle, PlaceHandle } from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Tag = defineComponent({ name: "FlatZTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Bare = definePrefab([Tag]);
const At2d = definePrefab([Tag], { init: (_p: void, set) => set.at(0, 0) });
const At3d = definePrefab([Tag], { init: (_p: void, set) => set.at3d(0, 0, 0) });

/** The sentence a dev build logs for `name`. */
const warning = (name: string): string =>
  `"${name}": the z of \`at\` is ignored, a 2D node has no z. For a 3D pose, call set.at3d(x, y, z) in the prefab init.`;

interface Rig {
  readonly handle: RealEngineHandle;
  /** The message of every `warn` entry of this engine, in order. */
  readonly warns: string[];
}

/** Boots a real engine whose logger delivers its warnings into `warns`, then disposes it. */
async function withEngine(body: (rig: Rig) => Promise<void>): Promise<void> {
  const warns: string[] = [];
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 512,
    logger: {
      providers: [
        {
          handle: (entry) => {
            if (entry.level === "warn") warns.push(entry.message);
          },
        },
      ],
    },
  });
  try {
    await handle.advance(0, STEP);
    await body({ handle, warns });
  } finally {
    await handle.dispose();
  }
}

async function install<Props, API>(
  handle: RealEngineHandle,
  actor: ActorDefinition<Props, API>,
): Promise<void> {
  await handle.engine.use(actor._plugin);
}

/** An installed actor of `prefab` with an empty factory. */
async function installed(handle: RealEngineHandle, name: string, prefab: typeof Bare) {
  const actor = defineActor(name, prefab, () => {});
  await install(handle, actor);
  return actor;
}

/** An installed actor whose plugin copy has no placer: it is placed after its spawn. */
async function plain(handle: RealEngineHandle, name: string) {
  const actor = defineActor(name, Bare, () => {});
  const copy = { ...actor, _plugin: { ...actor._plugin } };
  await install(handle, copy);
  return copy;
}

/** The `useChildren()` handle of a spawned actor with no place. */
async function owner(handle: RealEngineHandle): Promise<ChildrenHandle> {
  const kept: ChildrenHandle[] = [];
  const Owner = defineActor("flatz-owner", Bare, () => void kept.push(useChildren()));
  await install(handle, Owner);
  handle.engine.run(() => Owner._plugin.spawn());
  const [children] = kept;
  if (children === undefined) throw new Error("the owner has no children handle");
  return children;
}

async function load(
  handle: RealEngineHandle,
  factory: () => Record<string, PlaceHandle<unknown>>,
): Promise<void> {
  const layout = defineLayout(factory);
  await handle.engine.run(() => useLayout(layout, { lazy: true })).load();
}

/** The local 2D node of `id`: `none` when it has no node. */
function node(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_local_x?.(idx)},${wasm.get_entity_local_y?.(idx)}`;
}

/** The world `z` of the 3D node of `id`, or `undefined` when it has no node. It adds nothing. */
function depth(handle: RealEngineHandle, id: EntityId): number | undefined {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.transform3d_has?.(idx) !== true) return undefined;
  const ptr = handle.bridge.allocSharedBuffer(40);
  const view = handle.engine.memory.view({
    name: "flatz-node",
    type: "f32",
    ptr: () => ptr,
    length: () => 10,
  });
  try {
    wasm.transform3d_read_world?.(idx, ptr);
    return view.array[2];
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
  }
}

it.runIf(__GWEN_DEV__)("flat z: spawn warns and keeps the 2D pose", () =>
  withEngine(async ({ handle, warns }) => {
    const Unit = await installed(handle, "flatz-spawn", Bare);
    const id = handle.engine.run(() => useActor(Unit).spawn({ at: [1, 2, 3] }));
    expect([warns, node(handle, id)]).toEqual([[warning("flatz-spawn")], "1,2"]);
  }),
);

it.runIf(__GWEN_DEV__)("flat z: once per engine and actor name", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const Many = defineActor("flatz-many", Bare, () => {});
      const Other = defineActor("flatz-other", Bare, () => {});
      const Shared = defineActor("flatz-shared", Bare, () => {});
      const Pool = defineActorPool(Shared, { size: 1 });
      for (const actor of [Many, Other, Shared]) await install(first.handle, actor);
      await install(second.handle, Many);
      await first.handle.engine.use(Pool.plugin);

      const spawn = (rig: Rig, actor: typeof Many): void => {
        rig.handle.engine.run(() => useActor(actor).spawn({ at: [1, 2, 3] }));
      };
      for (let i = 0; i < 100; i += 1) spawn(first, Many);
      spawn(first, Other);
      spawn(second, Many);

      // A reuse warns first here, and the spawn of the same actor stays silent.
      const pool = first.handle.engine.run(() => useActorPool(Pool));
      pool.release(pool.acquire());
      await first.handle.advance(1, STEP);
      pool.acquire({ at: [1, 2, 3] });
      spawn(first, Shared);

      expect([first.warns, second.warns]).toEqual([
        [warning("flatz-many"), warning("flatz-other"), warning("flatz-shared")],
        [warning("flatz-many")],
      ]);
    }),
  ),
);

it.runIf(__GWEN_DEV__)("flat z: only a non-zero z warns", () =>
  withEngine(async ({ handle, warns }) => {
    const Unit = await installed(handle, "flatz-zero", Bare);
    handle.engine.run(() => {
      const units = useActor(Unit);
      units.spawn({ at: [1, 2] });
      units.spawn({ at: [1, 2, 0] });
      units.spawn({ at: [1, 2, -0] });
      units.spawn({ rotation: 1 });
      units.spawn();
    });
    const silent = [...warns];
    handle.engine.run(() => useActor(Unit).spawn({ at: [1, 2, 3] }));
    expect([silent, warns]).toEqual([[], [warning("flatz-zero")]]);
  }),
);

it.runIf(__GWEN_DEV__)("flat z: set.at3d takes the z, set.at warns", () =>
  withEngine(async ({ handle, warns }) => {
    const Deep = defineActor("flatz-deep", At3d, () => {});
    const Flat = defineActor("flatz-flat", At2d, () => {});
    await install(handle, Deep);
    await install(handle, Flat);
    const id = handle.engine.run(() => useActor(Deep).spawn(undefined, { at: [1, 2, 3] }));
    await handle.advance(1, STEP);
    const deep = [...warns];
    handle.engine.run(() => useActor(Flat).spawn(undefined, { at: [1, 2, 3] }));
    expect([deep, depth(handle, id), warns]).toEqual([[], 3, [warning("flatz-flat")]]);
  }),
);

it.runIf(__GWEN_DEV__)("flat z: pool acquire on a new and a reused slot", () =>
  withEngine(async ({ handle, warns }) => {
    const Fresh = defineActor("flatz-fresh", Bare, () => {});
    const Reused = defineActor("flatz-reused", Bare, () => {});
    const FreshPool = defineActorPool(Fresh, { size: 1 });
    const ReusedPool = defineActorPool(Reused, { size: 1 });
    for (const actor of [Fresh, Reused]) await install(handle, actor);
    await handle.engine.use(FreshPool.plugin);
    await handle.engine.use(ReusedPool.plugin);

    handle.engine.run(() => useActorPool(FreshPool)).acquire({ at: [1, 2, 3] });
    const onNew = [...warns];

    const pool = handle.engine.run(() => useActorPool(ReusedPool));
    const id = pool.acquire({ at: [1, 2] });
    pool.release(id);
    await handle.advance(1, STEP);
    const again = pool.acquire({ at: [5, 6, 7] });

    expect([onNew, again === id, node(handle, again), warns]).toEqual([
      [warning("flatz-fresh")],
      true,
      "5,6",
      [warning("flatz-fresh"), warning("flatz-reused")],
    ]);
  }),
);

it.runIf(__GWEN_DEV__)("flat z: placeActor and children add", () =>
  withEngine(async ({ handle, warns }) => {
    const Placed = await installed(handle, "flatz-placed", Bare);
    const Child = await installed(handle, "flatz-child", Bare);
    const children = await owner(handle);
    await load(handle, () => ({ a: placeActor(Placed, { at: [1, 2, 3] }) }));
    handle.engine.run(() => children.add(Child, { at: [1, 2, 3] }));
    expect(warns).toEqual([warning("flatz-placed"), warning("flatz-child")]);
  }),
);

it.runIf(__GWEN_DEV__)("flat z: a plugin with no placer", () =>
  withEngine(async ({ handle, warns }) => {
    const Spawned = await plain(handle, "flatz-plain-spawn");
    const Placed = await plain(handle, "flatz-plain-place");
    const Child = await plain(handle, "flatz-plain-add");
    const children = await owner(handle);
    handle.engine.run(() => useActor(Spawned).spawn({ at: [1, 2, 3] }));
    await load(handle, () => ({ a: placeActor(Placed, { at: [1, 2, 3] }) }));
    handle.engine.run(() => children.add(Child, { at: [1, 2, 3] }));
    expect(warns).toEqual([
      warning("flatz-plain-spawn"),
      warning("flatz-plain-place"),
      warning("flatz-plain-add"),
    ]);
  }),
);

it.runIf(__GWEN_DEV__)("flat z: placeGroup and prefabs are named", () =>
  withEngine(async ({ handle, warns }) => {
    const Crate = definePrefab([Tag], { name: "flatz-crate" });
    const Coin = definePrefab([Tag], { name: "flatz-coin" });
    await load(handle, () => ({
      group: placeGroup({ at: [1, 2, 3] }),
      crate: placePrefab(Crate, { at: [1, 2, 3] }),
    }));
    handle.engine.run(() => usePrefab(Coin)).spawn({ at: [1, 2, 3] });
    expect(warns).toEqual([warning("placeGroup"), warning("flatz-crate"), warning("flatz-coin")]);
  }),
);
