/** An actor with no prefab, placed with a three-number `at` on a 3D engine. Real WASM. */
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";

import type { ActorDefinition, ChildrenHandle, PlaceHandle } from "../../src/actor/index.js";
import * as A from "../../src/actor/index.js";
import type { CoreVariant } from "../../src/bridge/wasm-bridge-types.js";
import { defineComponent, Types } from "../../src/schema.js";
import { useQuery } from "../../src/system/index.js";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import { createRealEngine, type RealEngineHandle as Handle } from "./harness.js";

const STEP = 1 / 60;
const STILL = "q=0,0,0,1 s=1,1,1";
/** A quarter turn about z. */
const TURNED = "q=0,0,0.7071,0.7071";

const Tag = defineComponent({ name: "BarePlaceTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Empty = A.definePrefab([]);
const Deep = A.definePrefab([Tag], { init: (_p: void, set) => set.at3d(100, 0, 0) });
const Flat = A.definePrefab([Tag]);

/** Boots a real engine whose warnings land in `warns`, runs `body`, disposes it. */
async function withEngine(
  body: (handle: Handle, warns: string[]) => Promise<void>,
  variant: CoreVariant = "light",
): Promise<void> {
  const warns: string[] = [];
  const handle = await createRealEngine({
    variant,
    maxEntities: 64,
    logger: {
      providers: [
        { handle: (entry) => void (entry.level === "warn" && warns.push(entry.message)) },
      ],
    },
  });
  try {
    await handle.advance(0, STEP);
    await body(handle, warns);
  } finally {
    await handle.dispose();
  }
}

async function install<Props, API>(handle: Handle, actor: ActorDefinition<Props, API>) {
  await handle.engine.use(actor.plugin);
  return actor;
}

/** An installed actor with no prefab and an empty factory. */
const bare = (handle: Handle, name: string) =>
  install(
    handle,
    A.defineActor(name, () => {}),
  );

async function openPool<Props, API>(handle: Handle, actor: ActorDefinition<Props, API>) {
  const Pool = A.defineActorPool(await install(handle, actor), { size: 1 });
  await handle.engine.use(Pool.plugin);
  return handle.engine.run(() => A.useActorPool(Pool));
}

/** Releases `id` and runs the frame that flushes the release. */
async function endLife(handle: Handle, pool: { release(id: EntityId): void }, id: EntityId) {
  pool.release(id);
  await handle.advance(1, STEP);
}

/** The `useChildren()` handle of a spawned actor with a 2D prefab. */
async function owner(handle: Handle): Promise<ChildrenHandle> {
  const kept: ChildrenHandle[] = [];
  const Owner = await install(
    handle,
    A.defineActor("bare3d-owner", Flat, () => void kept.push(A.useChildren())),
  );
  handle.engine.run(() => A.useActor(Owner).spawn());
  const [children] = kept;
  if (children === undefined) throw new Error("the owner has no children handle");
  return children;
}

/** Loads a layout that places `actor` with `options`, and returns the handle of the place. */
async function placed<Props, API>(
  handle: Handle,
  actor: ActorDefinition<Props, API>,
  options: Parameters<typeof A.placeActor<Props, API>>[1],
): Promise<PlaceHandle<API>> {
  const made: PlaceHandle<API>[] = [];
  const Level = A.defineLayout(() => {
    made.push(A.placeActor(actor, options));
    return {};
  });
  await handle.engine.run(() => A.useLayout(Level, { lazy: true })).load();
  const [first] = made;
  if (first === undefined) throw new Error("the layout placed nothing");
  return first;
}

/** The world pose of the 3D node of `id`, to 4 decimals: `none` with no node. It adds nothing. */
function node3(handle: Handle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.transform3d_has?.(idx) !== true) return "none";
  const ptr = handle.bridge.allocSharedBuffer(40);
  const at = { ptr: () => ptr, length: () => 10 };
  const view = handle.engine.memory.view({ name: "bare-place-node", type: "f32", ...at });
  try {
    wasm.transform3d_read_world?.(idx, ptr);
    const v = Array.from(view.array, (n) => Number(n.toFixed(4)));
    return `${v.slice(0, 3)} q=${v.slice(3, 7)} s=${v.slice(7)}`;
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
  }
}

/** The local 2D node of `id`: `none` with no node. */
function node2(handle: Handle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_local_x?.(idx)},${wasm.get_entity_local_y?.(idx)}`;
}

/** The 3D node, then the 2D node. */
const nodes = (handle: Handle, id: EntityId): string[] => [node3(handle, id), node2(handle, id)];

/** `run` inside one open chunk loop of the engine. */
function inOpenLoop(handle: Handle, run: () => void): void {
  handle.engine.addComponent(handle.engine.createEntity(), Tag, { v: 0 });
  const query = handle.engine.run(() => useQuery([Tag]));
  for (const _chunk of query) {
    run();
    break;
  }
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
}

describe("defineActor with no prefab, placed with three numbers", () => {
  it("four calls place in 3D", () =>
    withEngine(async (handle, warns) => {
      const read: string[] = [];
      const reader = (name: string) =>
        install(
          handle,
          A.defineActor(name, () => {
            const w = A.useTransform3D().world;
            read.push(`${w.x},${w.y},${w.z} s=${w.scaleX},${w.scaleY},${w.scaleZ}`);
          }),
        );
      const at: [number, number, number] = [1, 2, 3];
      const Spawned = await reader("bare3d-spawn");
      const pool = await openPool(handle, await reader("bare3d-acquire"));
      const Placed = await reader("bare3d-placed");
      const Child = await reader("bare3d-child");
      const children = await owner(handle);

      const ids = [
        handle.engine.run(() => A.useActor(Spawned).spawn({ at })),
        pool.acquire({ at }),
        (await placed(handle, Placed, { at })).entityId,
        handle.engine.run(() => children.add(Child, { at })).entityId,
      ];

      const there = [`1,2,3 ${STILL}`, "none"];
      expect({ read, nodes: ids.map((id) => nodes(handle, id)), warns }).toEqual({
        read: ids.map(() => "1,2,3 s=1,1,1"),
        nodes: ids.map(() => there),
        warns: [],
      });
    }));

  it("rotation and scale", () =>
    withEngine(async (handle) => {
      const Unit = await bare(handle, "bare3d-turned");
      const spawn = (scale: number | [number, number]) =>
        handle.engine.run(() =>
          A.useActor(Unit).spawn({ at: [1, 2, 3], rotation: Math.PI / 2, scale }),
        );
      const ids = [spawn(2), spawn([2, 3]), spawn(0)];
      expect(ids.map((id) => node3(handle, id))).toEqual([
        `1,2,3 ${TURNED} s=2,2,2`,
        `1,2,3 ${TURNED} s=2,3,1`,
        `1,2,3 ${TURNED} s=0,0,0`,
      ]);
    }));

  it("3D parent only", () =>
    withEngine(async (handle) => {
      const Root = await install(
        handle,
        A.defineActor("bare3d-root", Deep, () => {}),
      );
      const Side = await install(
        handle,
        A.defineActor("bare3d-side", Flat, () => {}),
      );
      const Unit = await bare(handle, "bare3d-under");
      const pool = await openPool(
        handle,
        A.defineActor("bare3d-under-pool", () => {}),
      );
      const far = { entityId: handle.engine.run(() => A.useActor(Root).spawn()) };
      const flat = { entityId: handle.engine.run(() => A.useActor(Side).spawn({ at: [9, 9] })) };
      const units = handle.engine.run(() => A.useActor(Unit));

      const child = units.spawn({ at: [1, 2, 3], parent: far });
      const before = handle.engine.getStats().entityCount;
      const spawned = codeOf(() => units.spawn({ at: [1, 2, 3], parent: flat }));
      const created = handle.engine.getStats().entityCount - before;

      const id = pool.acquire({ at: [4, 5, 6] });
      await endLife(handle, pool, id);
      const again = pool.acquire({ at: [1, 2, 3], parent: far });
      await handle.advance(1, STEP);
      const under = [again === id, ...nodes(handle, again)];
      await endLife(handle, pool, again);
      // A life with no place leaves the parent and the pose.
      pool.acquire();
      await handle.advance(1, STEP);
      const freed = nodes(handle, id);
      await endLife(handle, pool, id);
      const reused = codeOf(() => pool.acquire({ at: [7, 8, 9], parent: flat }));

      const refused = "CORE:INVALID_PARENT";
      expect({
        child: nodes(handle, child),
        spawned,
        created,
        under,
        freed,
        reused,
        kept: nodes(handle, id),
      }).toEqual({
        child: [`101,2,3 ${STILL}`, "none"],
        spawned: refused,
        created: 0,
        under: [true, `101,2,3 ${STILL}`, "none"],
        freed: [`0,0,0 ${STILL}`, "none"],
        reused: refused,
        kept: [`0,0,0 ${STILL}`, "none"],
      });
    }));

  it("moveTo in 3D", () =>
    withEngine(async (handle) => {
      const Placed = await bare(handle, "bare3d-move-placed");
      const Child = await bare(handle, "bare3d-move-child");
      const children = await owner(handle);
      const at: [number, number, number] = [1, 2, 3];
      const handles = [
        await placed(handle, Placed, { at }),
        handle.engine.run(() => children.add(Child, { at })),
      ];
      for (const each of handles) each.moveTo([7, 8, 9]);
      await handle.advance(1, STEP);
      const moved = [`7,8,9 ${STILL}`, "none"];
      expect(handles.map((each) => nodes(handle, each.entityId))).toEqual([moved, moved]);
    }));

  it("chunk loop in 3D", () =>
    withEngine(async (handle) => {
      const Unit = await bare(handle, "bare3d-loop");
      const Child = await bare(handle, "bare3d-loop-child");
      const Placed = await bare(handle, "bare3d-loop-placed");
      const pool = await openPool(
        handle,
        A.defineActor("bare3d-loop-pool", () => {}),
      );
      const children = await owner(handle);
      const old = pool.acquire({ at: [9, 9, 9] });
      await endLife(handle, pool, old);
      const fresh = await openPool(
        handle,
        A.defineActor("bare3d-loop-fresh", () => {}),
      );
      const made: PlaceHandle<void>[] = [];
      const Level = A.defineLayout(() => {
        made.push(A.placeActor(Placed, { at: [1, 2, 3] }));
        return {};
      });
      const level = handle.engine.run(() => A.useLayout(Level, { lazy: true }));
      const ids: EntityId[] = [];
      let loading: Promise<void> = Promise.resolve();

      inOpenLoop(handle, () => {
        ids.push(handle.engine.run(() => A.useActor(Unit).spawn({ at: [1, 2, 3] })));
        ids.push(pool.acquire({ at: [1, 2, 3] }));
        ids.push(fresh.acquire({ at: [1, 2, 3] }));
        const child = handle.engine.run(() => children.add(Child, { at: [0, 0, 0] }));
        child.moveTo([1, 2, 3]);
        ids.push(child.entityId);
        loading = level.load();
      });
      await loading;
      await handle.advance(1, STEP);
      ids.push(...made.map((each) => each.entityId));

      const there = [`1,2,3 ${STILL}`, "none"];
      expect([ids[1] === old, ...ids.map((id) => nodes(handle, id))]).toEqual([
        true,
        there,
        there,
        there,
        there,
        there,
      ]);
    }));

  it("reuse takes the new place", () =>
    withEngine(async (handle) => {
      const seen: string[] = [];
      const pool = await openPool(
        handle,
        A.defineActor("bare3d-reset", () => {
          const t = A.useTransform3D();
          A.onReset(() => {
            const w = t.world;
            seen.push(`${w.x},${w.y},${w.z} qz=${w.qz.toFixed(4)} s=${w.scaleX}`);
          });
        }),
      );
      const id = pool.acquire({ at: [1, 2, 3] });
      await endLife(handle, pool, id);
      const again = pool.acquire({ at: [4, 5, 6], rotation: Math.PI / 2, scale: 2 });
      expect([again === id, seen, node2(handle, id)]).toEqual([
        true,
        ["4,5,6 qz=0.7071 s=2"],
        "none",
      ]);
    }));

  it("mixed lives keep no old pose", () =>
    withEngine(async (handle) => {
      const pool = await openPool(
        handle,
        A.defineActor("bare3d-mixed", () => {}),
      );
      const id = pool.acquire({ at: [7, 8] });
      const lives: string[][] = [];
      const next = async (place?: Parameters<typeof pool.acquire>[0]): Promise<void> => {
        await endLife(handle, pool, id);
        pool.acquire(place);
        lives.push(nodes(handle, id));
      };
      const tilted: Parameters<typeof next>[0] = {
        at: [1, 2, 3],
        rotation: Math.PI / 2,
        scale: 3,
      };
      const later: Parameters<typeof next>[0][] = [
        { at: [7, 8] },
        undefined,
        { rotation: 1 },
        { scale: 4 },
      ];
      for (const place of later) {
        await next(tilted);
        await next(place);
      }
      // A later life of the same kind keeps none either.
      await next({ at: [7, 8] });

      // Two numbers pose the 2D node only: the 3D pose the factory gave does not come back.
      const own = await openPool(
        handle,
        A.defineActor("bare3d-own", () => {
          A.useTransform().setPosition(3, 3);
          A.useTransform3D().setPosition(5, 5, 5);
        }),
      );
      const kept = own.acquire();
      await endLife(handle, own, kept);
      own.acquire({ at: [7, 8] });

      const origin = `0,0,0 ${STILL}`;
      // Two numbers first: the 2D node stays, back at 0,0 once a life has three.
      const three = [`1,2,3 ${TURNED} s=3,3,3`, "0,0"];
      expect({ lives, kept: nodes(handle, kept) }).toEqual({
        lives: [
          three,
          [origin, "7,8"],
          three,
          [origin, "0,0"],
          three,
          [origin, "0,0"],
          three,
          [origin, "0,0"],
          [origin, "7,8"],
        ],
        kept: [`0,0,0 ${STILL}`, "7,8"],
      });
    }));

  it("three numbers decide", () =>
    withEngine(async (handle) => {
      const Unit = await bare(handle, "bare3d-count");
      const Listed = await install(
        handle,
        A.defineActor("bare3d-empty", Empty, () => {}),
      );
      const ids = handle.engine.run(() => {
        const units = A.useActor(Unit);
        return [
          units.spawn({ at: [1, 2, 0] }),
          units.spawn({ at: [1, 2] }),
          units.spawn({ rotation: 1 }),
          units.spawn(),
          A.useActor(Listed).spawn({ at: [1, 2, 3] }),
        ];
      });
      expect(ids.map((id) => node3(handle, id))).toEqual([
        `1,2,0 ${STILL}`,
        "none",
        "none",
        "none",
        "none",
      ]);
    }));

  it.runIf(__GWEN_DEV__)("physics2d warns once", () =>
    withEngine((light, lightWarns) =>
      withEngine(async (flat, flatWarns) => {
        const Shared = A.defineActor("bare3d-two", () => {});
        await light.engine.use(Shared.plugin);
        await flat.engine.use(Shared.plugin);
        const spawn = (handle: Handle) =>
          handle.engine.run(() => A.useActor(Shared).spawn({ at: [1, 2, 3] }));

        const flatIds = [spawn(flat), spawn(flat)];
        const deep = spawn(light);

        expect({
          light: [...nodes(light, deep), lightWarns],
          flat: [...flatIds.map((id) => nodes(flat, id)), flatWarns.length],
        }).toEqual({
          light: [`1,2,3 ${STILL}`, "none", []],
          flat: [["none", "1,2"], ["none", "1,2"], 1],
        });
      }, "physics2d"),
    ),
  );
});
