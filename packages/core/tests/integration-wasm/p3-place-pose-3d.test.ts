/** The place of a `set.at3d` actor: one 3D node before the factory. Real WASM, public API only. */
import { expect, it } from "vitest";
import { GwenError, type SpawnPlace } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { CoreVariant } from "../../src/bridge/wasm-bridge-types.js";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import {
  defineActor,
  defineLayout,
  definePrefab,
  placeActor,
  placeGroup,
  placePrefab,
  useActor,
  useChildren,
  useEntityId,
  useLayout,
  useTransform3D,
} from "../../src/actor/index";
import type { ActorDefinition, ChildrenHandle, PlaceHandle } from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const Tag = defineComponent({ name: "P3dTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Extra = defineComponent({ name: "P3dX", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Bare = definePrefab([Tag]);
const Flat = definePrefab([Tag], { init: (_p: void, set) => set.at(1, 2) });
const At3d = definePrefab([Tag], { init: (_p: void, set) => set.at3d(1, 2, 3) });
const Far = definePrefab([Tag], { init: (_p: void, set) => set.at3d(10, 20, 30) });
const Turned = definePrefab([Tag], {
  init: (_p: void, set) => set.at3d(1, 2, 3, { x: 0.5, y: 0.5, z: 0.5, w: 0.5 }),
});

const STILL = "q=0,0,0,1 s=1,1,1";
const HALF = "q=0.5,0.5,0.5,0.5";

type Body = (handle: RealEngineHandle) => Promise<void>;
type Actor = ActorDefinition<void, void>;
type Parent = PlaceHandle<unknown>;
type Refs = Record<string, Parent>;

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: Body, variant: CoreVariant = "light"): Promise<void> {
  const handle = await createRealEngine({ variant, maxEntities: 64 });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** The 2D node of `id`, or `none`. */
function node2(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_local_x?.(idx)},${wasm.get_entity_local_y?.(idx)}`;
}

/** The world pose of the 3D node of `id`, rounded: `none` when it has no node. It adds nothing. */
function node3(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.transform3d_has?.(idx) !== true) return "none";
  const ptr = handle.bridge.allocSharedBuffer(40);
  const view = handle.engine.memory.view({
    name: "p3d-node",
    type: "f32",
    ptr: () => ptr,
    length: () => 10,
  });
  try {
    wasm.transform3d_read_world?.(idx, ptr);
    const [x, y, z, qx, qy, qz, qw, sx, sy, sz] = Array.from(
      view.array,
      (n) => Math.round(n * 1e4) / 1e4,
    );
    return `${x},${y},${z} q=${qx},${qy},${qz},${qw} s=${sx},${sy},${sz}`;
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
  }
}

const codeFrom = (e: unknown): string => (e instanceof GwenError ? e.code : String(e));

/** The code of what `run` throws, the text of an untyped error, or `undefined`. */
function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return codeFrom(error);
  }
}

/** A parent handle on `id`. */
function handleOf(id: EntityId): Parent {
  return { entityId: id, api: undefined, moveTo: () => {}, despawn: () => {} };
}

/** Both nodes of `id`. */
const nodes = (handle: RealEngineHandle, id: EntityId): string =>
  `${node3(handle, id)} 2d=${node2(handle, id)}`;

/** An installed actor of `prefab`. */
async function installed(
  handle: RealEngineHandle,
  name: string,
  prefab: typeof Bare,
  factory: () => void = () => {},
): Promise<Actor> {
  const actor = defineActor(name, prefab, factory);
  await handle.engine.use(actor._plugin);
  return actor;
}

/** An installed actor of `prefab` whose factory records the nodes it finds. */
async function recorder(handle: RealEngineHandle, name: string, prefab: typeof Bare) {
  const seen: string[] = [];
  const actor = await installed(handle, name, prefab, () => {
    seen.push(nodes(handle, useEntityId()));
  });
  return { actor, seen };
}

/** Spawn an actor with no node and return its `useChildren()` handle. */
async function owner(handle: RealEngineHandle): Promise<ChildrenHandle> {
  const kept: ChildrenHandle[] = [];
  const Owner = await installed(handle, "p3d-owner", Bare, () => void kept.push(useChildren()));
  handle.engine.run(() => Owner._plugin.spawn());
  const [children] = kept;
  if (children === undefined) throw new Error("the owner has no children handle");
  return children;
}

/** Spawn `actor` outside a layout and return a handle on it. */
function spawned(handle: RealEngineHandle, actor: Actor): Parent {
  return handleOf(handle.engine.run(() => useActor(actor).spawn()));
}

/** Load a layout of `factory`, in one pass or by chunks of `chunkSize`. */
function load(handle: RealEngineHandle, factory: () => Refs, chunkSize?: number): Promise<void> {
  const layout = defineLayout(factory);
  const options = chunkSize === undefined ? { lazy: true } : { lazy: true, chunkSize };
  return handle.engine.run(() => useLayout(layout, options)).load();
}

/** A `placeGroup` of a one-pass layout, which spawns at once: a 2D node, no 3D node. */
function placedGroup(handle: RealEngineHandle): Parent {
  const made: Parent[] = [];
  void load(handle, () => {
    const group = placeGroup();
    made.push(group);
    return { group };
  });
  const [group] = made;
  if (group === undefined) throw new Error("the layout placed no group");
  return group;
}

/** Run `body` once, inside an open chunk loop over the `Tag` entities. */
function inLoop(handle: RealEngineHandle, body: () => void): void {
  const query = handle.engine.run(() => useQuery([Tag]));
  for (const _chunk of query) {
    body();
    break;
  }
}

it("at, scale and parent", async () => {
  const seen: string[] = [];
  for (const variant of ["light", "physics3d"] as const) {
    await withEngine(async (handle) => {
      const root = await installed(handle, `p3d-root-${variant}`, Far);
      const child = await recorder(handle, `p3d-child-${variant}`, At3d);
      await load(handle, () => {
        const parent = placeActor(root);
        return { parent, a: placeActor(child.actor, { at: [4, 5, 6], scale: 2, parent }) };
      });
      seen.push(...child.seen);
    }, variant);
  }
  // The root is at 10,20,30, so the world pose reads the local 4,5,6 under it.
  const one = "14,25,36 q=0,0,0,1 s=2,2,2 2d=none";
  expect(seen).toEqual([one, one]);
});

it("field by field", () =>
  withEngine(async (handle) => {
    const root = await installed(handle, "p3d-fields-root", Far);
    const child = await recorder(handle, "p3d-fields", Turned);
    const cases: [Omit<SpawnPlace, "parent">, string][] = [
      [{}, `1,2,3 ${HALF} s=1,1,1`],
      [{ at: [7, 8] }, `7,8,0 ${HALF} s=1,1,1`],
      [{ at: [7, 8, 9] }, `7,8,9 ${HALF} s=1,1,1`],
      [{ at: [0, 0, 0] }, `0,0,0 ${HALF} s=1,1,1`],
      [{ rotation: Math.PI / 2 }, "1,2,3 q=0,0,0.7071,0.7071 s=1,1,1"],
      [{ rotation: 0 }, `1,2,3 ${STILL}`],
      [{ scale: 3 }, `1,2,3 ${HALF} s=3,3,3`],
      [{ scale: [4, 5] }, `1,2,3 ${HALF} s=4,5,1`],
      [{ scale: 0 }, `1,2,3 ${HALF} s=0,0,0`],
    ];
    await load(handle, () => {
      const parent = placeActor(root);
      for (const [place] of cases) placeActor(child.actor, place);
      return { parent, a: placeActor(child.actor, { parent }) };
    });
    const wanted = [...cases.map(([, pose]) => pose), `11,22,33 ${HALF} s=1,1,1`];
    expect(child.seen).toEqual(wanted.map((pose) => `${pose} 2d=none`));
  }));

it("add, chunks, two engines", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      let current = first;
      const seen: string[] = [];
      const Root = defineActor("p3d-two-root", Far, () => {});
      const Child = defineActor("p3d-two-child", At3d, () => {
        seen.push(nodes(current, useEntityId()));
      });
      const place = async (handle: RealEngineHandle, x: number): Promise<void> => {
        current = handle;
        await handle.engine.use(Root._plugin);
        await handle.engine.use(Child._plugin);
        const children = await owner(handle);
        handle.engine.run(() => {
          const parent = children.add(Root, { at: [x, 0, 0] });
          children.add(Child, { at: [4, 5], scale: 2, parent });
        });
        const at = (y: number): Parent => placeActor(Child, { at: [x, y, y] });
        const loaded = load(handle, () => ({ a: at(1), b: at(2) }), 1);
        for (let frame = 0; frame < 3; frame += 1) await handle.engine.advance(1 / 60);
        await loaded;
      };
      await place(first, 100);
      await place(second, 200);
      const one = (x: number): string[] => [
        `${x + 4},5,0 q=0,0,0,1 s=2,2,2 2d=none`,
        `${x},1,1 ${STILL} 2d=none`,
        `${x},2,2 ${STILL} 2d=none`,
      ];
      expect(seen).toEqual([...one(100), ...one(200)]);
    }),
  ));

it("bad parent", () =>
  withEngine(async (handle) => {
    const posed = await installed(handle, "p3d-bad-posed", At3d);
    const flat = await installed(handle, "p3d-bad-flat", Bare);
    const child = await recorder(handle, "p3d-bad-child", At3d);
    const children = await owner(handle);

    // A destroyed 3D entity whose index another live 3D entity holds now.
    const recycled = spawned(handle, posed);
    handle.engine.run(() => posed._plugin.despawn(recycled.entityId));
    spawned(handle, posed);
    const bare = spawned(handle, flat);
    const group = placedGroup(handle);
    // Two destroyed slots: the child takes the last one, a self-parent, and the other stays free.
    const free = handle.engine.createEntity();
    const self = handle.engine.createEntity();
    handle.engine.destroyEntity(free);
    handle.engine.destroyEntity(self);

    const before = handle.engine.getStats().entityCount;
    const added = [recycled, handleOf(free), handleOf(self), bare, group].map((parent) =>
      codeOf(() => handle.engine.run(() => children.add(child.actor, { parent }))),
    );
    const placed = await load(handle, () => ({
      a: placeActor(child.actor, { parent: bare }),
    })).then(() => undefined, codeFrom);
    const left = handle.engine.getStats().entityCount - before;
    expect([...added, placed, left, child.seen, children.all.size]).toEqual([
      ...Array.from({ length: 6 }, () => "CORE:INVALID_PARENT"),
      0,
      [],
      0,
    ]);
  }));

type LoopCase = Record<"posed" | "bare" | "flat" | "late", Actor> & {
  readonly handle: RealEngineHandle;
  readonly children: ChildrenHandle;
};

/** A parent queued in the loop: a child of the owner, of the actor `name`. */
const queued = (name: "posed" | "bare" | "flat" | "late") => (loop: LoopCase) => () =>
  loop.children.add(loop[name]);

/**
 * Add a child under the parent `inside` returns, in an open chunk loop. `prepare` runs before the
 * loop. Returns the code at the call, the code of the loop end, the child factory runs and the
 * entities the loop left.
 */
async function refusedIn(prepare: (loop: LoopCase) => () => Parent): Promise<unknown[]> {
  const got: unknown[] = [];
  await withEngine(async (handle) => {
    const late = await installed(handle, "p3d-late", Bare, () => {
      useTransform3D();
    });
    const posed = await installed(handle, "p3d-loop-posed", At3d);
    const bare = await installed(handle, "p3d-loop-bare", Bare);
    const flat = await installed(handle, "p3d-loop-flat", Flat);
    const child = await recorder(handle, "p3d-loop-child", At3d);
    const children = await owner(handle);
    const inside = prepare({ handle, children, posed, bare, flat, late });
    const before = handle.engine.getStats().entityCount;
    let atCall: string | undefined;
    const atEnd = codeOf(() =>
      inLoop(handle, () => {
        const parent = handle.engine.run(inside);
        atCall = codeOf(() => handle.engine.run(() => children.add(child.actor, { parent })));
      }),
    );
    got.push(atCall, atEnd, child.seen.length, handle.engine.getStats().entityCount - before);
  });
  return got;
}

it("refused in a loop", async () => {
  const destroyed = await refusedIn(({ handle, posed }) => {
    const parent = spawned(handle, posed);
    const other = handle.engine.createEntity();
    return () => {
      handle.engine.run(() => posed._plugin.despawn(parent.entityId));
      // The child takes the slot of `other`, not the one of the parent: no self-parent.
      handle.engine.destroyEntity(other);
      return parent;
    };
  });
  const oldNode = await refusedIn(({ handle, children, posed, bare }) => {
    const gone = spawned(handle, posed);
    return () => {
      handle.engine.run(() => posed._plugin.despawn(gone.entityId));
      // Takes the slot of `gone`, which still holds its 3D node in WASM.
      return children.add(bare);
    };
  });
  const refused = (left: number): unknown[] => ["CORE:INVALID_PARENT", undefined, 0, left];
  const got = {
    destroyed,
    group: await refusedIn(({ handle }) => placedGroup.bind(undefined, handle)),
    oldNode,
    noPose: await refusedIn(queued("bare")),
    flatPose: await refusedIn(queued("flat")),
    lateNode: await refusedIn(queued("late")),
    // The queued 3D write of one engine says nothing about the same slot of another one.
    samePosed: await refusedIn(queued("posed")),
    otherEngine: await refusedIn(queued("bare")),
  };
  expect(got).toEqual({
    destroyed: refused(-2),
    group: refused(1),
    oldNode: refused(0),
    noPose: refused(1),
    flatPose: refused(1),
    lateNode: refused(1),
    samePosed: [undefined, undefined, 1, 2],
    otherEngine: refused(1),
  });
});

it("queued parent", () =>
  withEngine(async (handle) => {
    const root = await installed(handle, "p3d-queued-root", Far);
    const child = await recorder(handle, "p3d-queued-child", At3d);
    const bare = await installed(handle, "p3d-queued-bare", Bare);
    const children = await owner(handle);
    const alive = spawned(handle, root);
    const gone = handle.engine.createEntity();
    const taken: Parent[] = [];
    let atCall: string | undefined;
    const atEnd = codeOf(() =>
      inLoop(handle, () => {
        atCall = codeOf(() => {
          handle.engine.destroyEntity(gone);
          // Takes the slot of `gone`, at the next generation.
          const queued = children.add(root);
          taken.push(queued);
          const under = children.add(child.actor, { at: [4, 5, 6], parent: queued });
          children.add(child.actor, { at: [1, 0, 0], parent: under });
          children.add(child.actor, { at: [2, 0, 0], parent: alive });
        });
      }),
    );
    // The record of `queued` says nothing about the next generation of its slot.
    taken[0]?.despawn();
    let stale: string | undefined;
    inLoop(handle, () => {
      const next = children.add(bare);
      taken.push(next);
      stale = codeOf(() => children.add(child.actor, { parent: next }));
    });
    const slots = new Set(taken.map((parent) => entityIndex(parent.entityId))).size;
    expect([slots, stale, atCall, atEnd, ...child.seen]).toEqual([
      1,
      "CORE:INVALID_PARENT",
      undefined,
      undefined,
      `14,25,36 ${STILL} 2d=none`,
      `15,25,36 ${STILL} 2d=none`,
      `12,20,30 ${STILL} 2d=none`,
    ]);
  }));

it.runIf(__GWEN_DEV__)("hot swap", () =>
  withEngine(async (handle) => {
    const v1 = definePrefab([Tag], { init: (_p: void, set) => set.at3d(1, 2, 3) });
    const v2 = definePrefab([Tag, Extra], {
      init: (_p: void, set) => {
        set.at3d(7, 8, 9);
        set(Extra, { v: 5 });
      },
    });
    const Old = defineActor("p3d-hot", v1, () => {});
    await handle.engine.use(Old._plugin);
    const id = handle.engine.run(() => useActor(Old).spawn());
    await hotReplaceActor(
      Old,
      defineActor("p3d-hot", v2, () => {}),
    );
    const got = [handle.engine.getComponent(id, Extra)?.v, nodes(handle, id)];
    expect(got).toEqual([5, `1,2,3 ${STILL} 2d=none`]);
  }),
);

it("moveTo moves the 3D node", async () => {
  const seen: string[][] = [];
  for (const variant of ["light", "physics3d"] as const) {
    await withEngine(async (handle) => {
      const root = await installed(handle, `p3d-move-root-${variant}`, Far);
      const posed = await installed(handle, `p3d-move-posed-${variant}`, Turned);
      const both = await installed(handle, `p3d-move-both-${variant}`, Flat, () => {
        useTransform3D();
      });
      const bare = await installed(handle, `p3d-move-bare-${variant}`, Bare);
      const children = await owner(handle);
      const made: Parent[] = [];
      await load(handle, () => {
        const parent = placeActor(root);
        made.push(
          placeActor(posed, { scale: 2, parent }),
          placePrefab(Turned, { scale: 2, parent }),
          placeActor(both),
        );
        return { parent };
      });
      handle.engine.run(() => {
        const parent = children.add(root);
        made.push(children.add(posed, { scale: 2, parent }), children.add(bare));
      });
      for (const moved of made) moved.moveTo([4, 5, 6]);
      seen.push(made.map((moved) => nodes(handle, moved.entityId)));
    }, variant);
  }
  // The roots are at 10,20,30, so a world pose reads the local 4,5,6 under them.
  const under = `14,25,36 ${HALF} s=2,2,2 2d=none`;
  const one = [under, under, `0,0,0 ${STILL} 2d=4,5`, under, "none 2d=none"];
  expect(seen).toEqual([one, one]);
});

it("moveTo with two numbers sets z to zero", () =>
  withEngine(async (handle) => {
    const posed = await installed(handle, "p3d-move-two", At3d);
    const children = await owner(handle);
    const made: Parent[] = [];
    await load(handle, () => {
      const a = placeActor(posed);
      made.push(a, placePrefab(At3d));
      return { a };
    });
    made.push(handle.engine.run(() => children.add(posed)));
    for (const moved of made) moved.moveTo([4, 5]);
    const flat = `4,5,0 ${STILL} 2d=none`;
    expect(made.map((moved) => nodes(handle, moved.entityId))).toEqual([flat, flat, flat]);
  }));

it("moveTo waits for the chunk loop", () =>
  withEngine(async (handle) => {
    const posed = await installed(handle, "p3d-move-loop", At3d);
    const children = await owner(handle);
    const live = handle.engine.run(() => children.add(posed));
    let queued: Parent | undefined;
    let inside: string[] = [];
    inLoop(handle, () => {
      queued = children.add(posed);
      queued.moveTo([4, 5, 6]);
      live.moveTo([7, 8, 9]);
      inside = [nodes(handle, queued.entityId), nodes(handle, live.entityId)];
    });
    const after = queued === undefined ? "no child" : nodes(handle, queued.entityId);
    expect([...inside, after]).toEqual([
      "none 2d=none",
      `7,8,9 ${STILL} 2d=none`,
      `4,5,6 ${STILL} 2d=none`,
    ]);
  }));
