/**
 * `set.at(x, y, rotation)` of a prefab `init`: the 2D pose of an actor spawn, written after the
 * rows and before the factory. A pool reuse runs `init` again and applies it. Real WASM, public
 * API only.
 */
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { isEntityDormant } from "../../src/engine/entity-dormancy";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { ActorDefinition, PrefabSetter } from "../../src/actor/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDisable,
  onEnable,
  onRelease,
  onReset,
  onStart,
  useActor,
  useActorPool,
  useEntityId,
  useTransform,
} from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Tag = defineComponent({ name: "P3PoseTag", schema: { v: Types.f32 }, defaults: { v: 0 } });

interface Start {
  x: number;
  y: number;
  r: number;
}

const Placed = definePrefab([Tag], {
  init: (p: Start, set) => set.at(p.x, p.y, p.r),
});

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine<T>(body: (handle: RealEngineHandle) => Promise<T>): Promise<T> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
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
    return String(error);
  }
}

/** The 2D node of `id` in the transform store: `none` when it has no node. */
function node(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_world_x?.(idx)},${wasm.get_entity_world_y?.(idx)} r=${wasm.get_entity_world_rotation?.(idx)}`;
}

/** An actor of `Placed` that records what `useTransform()` reads in its factory and `onStart`. */
function placedActor(name: string, seen: string[]) {
  return defineActor(name, Placed, () => {
    const t = useTransform();
    const read = (): string => `${t.worldRaw.x},${t.worldRaw.y} r=${t.worldRaw.rotation}`;
    seen.push(`factory ${read()}`);
    onStart(() => seen.push(`start ${read()}`));
  });
}

it("actor spawn: factory and onStart read the set.at pose and rotation", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const A = placedActor("p3-pose-spawn", seen);
    await handle.engine.use(A._plugin);
    const error = thrown(() =>
      handle.engine.run(() => useActor(A).spawn({ x: 40, y: 60, r: 0.5 })),
    );
    expect([error, ...seen]).toEqual([undefined, "factory 40,60 r=0.5", "start 40,60 r=0.5"]);
  }));

it("set.at(0, 0) adds a node at 0,0 and no set.at adds none", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const Zero = definePrefab([Tag], { init: (_p: void, set) => set.at(0, 0) });
    // Base inits run first: the own `set.at` replaces the whole pose, rotation included.
    const Base = definePrefab([Tag], { init: (_p: void, set) => set.at(1, 2, 0.5) });
    const Twice = definePrefab([Base], { init: (_p: void, set) => set.at(3, 4) });
    const AtZero = defineActor("p3-pose-zero", Zero, () => {
      seen.push(`zero ${node(handle, useEntityId())}`);
    });
    const Own = defineActor("p3-pose-twice", Twice, () => {
      seen.push(`twice ${node(handle, useEntityId())}`);
    });
    const Bare = defineActor("p3-pose-bare", definePrefab([Tag]), () => {
      seen.push(`bare ${node(handle, useEntityId())}`);
      const t = useTransform();
      seen.push(`bare after useTransform ${t.worldRaw.x},${t.worldRaw.y}`);
    });
    for (const actor of [AtZero, Own, Bare]) await handle.engine.use(actor._plugin);
    const error = thrown(() =>
      handle.engine.run(() => {
        useActor(AtZero).spawn();
        useActor(Own).spawn();
        useActor(Bare).spawn();
      }),
    );
    expect([error, ...seen]).toEqual([
      undefined,
      "zero 0,0 r=0",
      "twice 3,4 r=0",
      "bare none",
      "bare after useTransform 0,0",
    ]);
  }));

it("an init with no set.at gets no pose from the run before it", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const Maybe = definePrefab([Tag], {
      init: (p: { at: boolean }, set) => {
        if (p.at) set.at(7, 8, 0.25);
      },
    });
    const A = defineActor("p3-pose-reset", Maybe, () => {
      seen.push(node(handle, useEntityId()));
    });
    await handle.engine.use(A._plugin);
    const error = thrown(() =>
      handle.engine.run(() => {
        useActor(A).spawn({ at: true });
        useActor(A).spawn({ at: false });
      }),
    );
    expect([error, ...seen]).toEqual([undefined, "7,8 r=0.25", "none"]);
  }));

it("chunk loop: two queued spawns each read their own pose", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const A = placedActor("p3-pose-loop", seen);
    await handle.engine.use(A._plugin);
    handle.engine.addComponent(handle.engine.createEntity(), Tag, { v: 0 });
    const query = handle.engine.run(() => useQuery([Tag]));
    let error: string | undefined;
    let insideLoop = -1;
    for (const _chunk of query) {
      error = thrown(() =>
        handle.engine.run(() => {
          useActor(A).spawn({ x: 12, y: 13, r: 0.5 });
          useActor(A).spawn({ x: 21, y: 22, r: 1.5 });
        }),
      );
      insideLoop = seen.length;
      break;
    }
    expect([error, insideLoop, ...seen]).toEqual([
      undefined,
      0,
      "factory 12,13 r=0.5",
      "start 12,13 r=0.5",
      "factory 21,22 r=1.5",
      "start 21,22 r=1.5",
    ]);
  }));

it("two engines: each spawn reads its own set.at pose", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const seen: string[] = [];
      const A = placedActor("p3-pose-engines", seen);
      await first.engine.use(A._plugin);
      await second.engine.use(A._plugin);
      let nodes: string[] = [];
      const error = thrown(() => {
        const a = first.engine.run(() => useActor(A).spawn({ x: 1, y: 2, r: 0.5 }));
        const b = second.engine.run(() => useActor(A).spawn({ x: 3, y: 4, r: 1.5 }));
        nodes = [node(first, a), node(second, b)];
      });
      expect([error, seen, nodes]).toEqual([
        undefined,
        ["factory 1,2 r=0.5", "start 1,2 r=0.5", "factory 3,4 r=1.5", "start 3,4 r=1.5"],
        ["1,2 r=0.5", "3,4 r=1.5"],
      ]);
    }),
  ));

it("set.at after init returned throws CORE:PREFAB_INIT_ASYNC", () =>
  withEngine(async (handle) => {
    let kept: PrefabSetter<typeof Tag> | undefined;
    const Keeps = definePrefab([Tag], {
      init: (_p: void, set) => {
        kept = set;
      },
    });
    const A = defineActor("p3-pose-late", Keeps, () => {});
    await handle.engine.use(A._plugin);
    handle.engine.run(() => useActor(A).spawn());
    let caught: unknown;
    try {
      kept?.at(1, 2);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: "CORE:PREFAB_INIT_ASYNC",
      message: expect.stringMatching(/init of "p3-pose-late" wrote .* after it returned/),
    });
  }));

it("a node already on the entity moves and keeps its parent", () =>
  withEngine(async (handle) => {
    const A = defineActor("p3-pose-live", Placed, () => {});
    await handle.engine.use(A._plugin);
    const placement = handle.engine.getPlacementBridge();
    const parent = handle.engine.createEntity();
    placement.add_entity_transform(entityIndex(parent), 100, 200, 0, 1, 1);
    const unhook = handle.engine.hooks.hook("entity:spawn", (spawned) => {
      placement.add_entity_transform(entityIndex(spawned), 1, 1, 0.25, 1, 1);
      placement.set_entity_parent(entityIndex(spawned), entityIndex(parent), false);
    });
    let id: EntityId | undefined;
    const error = thrown(() => {
      id = handle.engine.run(() => useActor(A).spawn({ x: 10, y: 20, r: 0.5 }));
    });
    unhook();
    // A node that moves gets its world pose at the next transform update.
    await handle.advance(1, STEP);
    const read =
      id === undefined
        ? []
        : [handle.bridge.engine().has_entity_parent?.(entityIndex(id)), node(handle, id)];
    expect([error, ...read]).toEqual([undefined, true, "110,220 r=0.5"]);
  }));

const Shot = defineComponent({
  name: "P3PoseShot",
  schema: { damage: Types.f32, speed: Types.f32 },
  defaults: { damage: 1, speed: 1 },
});

const Marker = defineComponent({
  name: "P3PoseMarker",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});

/** The prefab default of `speed` is 7: `init` writes `damage` only, and the start position. */
const Armed = definePrefab([{ def: Shot, defaults: { speed: 7 } }], {
  init: (p: { damage: number; fail?: boolean }, set) => {
    if (p.fail) throw new Error("p3 init boom");
    set(Shot, { damage: p.damage });
    set.at(p.damage, 0, 0.5);
  },
});

/** Installs `actor` and `pool` on the engine of `handle`, and returns the pool handle. */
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

it("pool reuse moves the live node and keeps its parent", () =>
  withEngine(async (handle) => {
    const A = defineActor("p3-pose-pool-move", Placed, () => {});
    const pool = await openPool(handle, A);
    const placement = handle.engine.getPlacementBridge();
    const parent = handle.engine.createEntity();
    placement.add_entity_transform(entityIndex(parent), 0, 0, 0, 1, 1);
    const id = handle.engine.run(() => pool.acquire({ x: 10, y: 10, r: 0 }));
    placement.set_entity_parent(entityIndex(id), entityIndex(parent), false);
    await endLife(handle, pool, id);

    const again = handle.engine.run(() => pool.acquire({ x: 700, y: 50, r: 0.5 }));
    await handle.advance(1, STEP);
    const parented = handle.bridge.engine().has_entity_parent?.(entityIndex(again));
    expect([again === id, parented, node(handle, again)]).toEqual([true, true, "700,50 r=0.5"]);
  }));

it("pool reuse runs init once and patches the reset rows", () =>
  withEngine(async (handle) => {
    const inits: number[] = [];
    const Counted = definePrefab([{ def: Shot, defaults: { speed: 7 } }], {
      init: (p: { damage: number }, set) => {
        inits.push(p.damage);
        set(Shot, { damage: p.damage });
      },
    });
    const A = defineActor("p3-pose-pool-rows", Counted, () => {});
    const pool = await openPool(handle, A);
    const id = handle.engine.run(() => pool.acquire({ damage: 5 }));
    handle.engine.addComponent(id, Shot, { damage: 50, speed: 50 });
    await endLife(handle, pool, id);

    const again = handle.engine.run(() => pool.acquire({ damage: 9 }));
    const reused = handle.engine.getComponent(again, Shot);
    await endLife(handle, pool, again);
    // A dormant slot destroyed from outside is dropped: the next acquire spawns, one `init` run.
    handle.engine.destroyEntity(again);
    const fresh = handle.engine.run(() => pool.acquire({ damage: 3 }));
    expect([again === id, reused, fresh === id, inits]).toEqual([
      true,
      { damage: 9, speed: 7 },
      false,
      [5, 9, 3],
    ]);
  }));

it("pool reuse gives onReset the init rows and the last word on the node", () =>
  withEngine(async (handle) => {
    const rows: unknown[] = [];
    const A = defineActor("p3-pose-pool-reset", Armed, () => {
      const id = useEntityId();
      const t = useTransform();
      onReset(() => {
        rows.push(handle.engine.getComponent(id, Shot));
        t.setPosition(1, 2);
      });
    });
    const pool = await openPool(handle, A);
    const id = handle.engine.run(() => pool.acquire({ damage: 5 }));
    await endLife(handle, pool, id);

    const again = handle.engine.run(() => pool.acquire({ damage: 9 }));
    await handle.advance(1, STEP);
    expect([rows, node(handle, again)]).toEqual([[{ damage: 9, speed: 7 }], "1,2 r=0.5"]);
  }));

it("pool reuse adds a node on the first set.at and keeps it with none", () =>
  withEngine(async (handle) => {
    const Maybe = definePrefab([Tag], {
      init: (p: { at?: readonly [number, number] }, set) => {
        if (p.at) set.at(p.at[0], p.at[1]);
      },
    });
    const A = defineActor("p3-pose-pool-first", Maybe, () => {});
    const pool = await openPool(handle, A);
    const nodes: string[] = [];
    const lives = [{}, {}, { at: [0, 0] }, { at: [5, 6] }, {}] as const;
    const ids = new Set<EntityId>();
    for (const props of lives) {
      const id = handle.engine.run(() => pool.acquire(props));
      await handle.advance(1, STEP);
      nodes.push(node(handle, id));
      ids.add(id);
      await endLife(handle, pool, id);
    }
    expect([ids.size, nodes]).toEqual([1, ["none", "none", "0,0 r=0", "5,6 r=0", "5,6 r=0"]]);
  }));

it("init throwing on reuse leaves the slot untouched for the next acquire", () =>
  withEngine(async (handle) => {
    const log: string[] = [];
    const A = defineActor("p3-pose-pool-throw", Armed, () => {
      onReset(() => log.push("onReset"));
      onEnable(() => log.push("onEnable"));
      onDisable(() => log.push("onDisable"));
      onRelease(() => log.push("onRelease"));
    });
    const pool = await openPool(handle, A);
    const id = handle.engine.run(() => pool.acquire({ damage: 5 }));
    handle.engine.addComponent(id, Shot, { damage: 50, speed: 50 });
    await endLife(handle, pool, id);
    pool.hooks.hook("pool:acquire", () => {
      log.push("pool:acquire");
    });
    handle.engine.hooks.hook("actor:enable", () => {
      log.push("actor:enable");
    });
    log.length = 0;

    const error = thrown(() => handle.engine.run(() => pool.acquire({ damage: 9, fail: true })));
    const { active, available } = pool.stats();
    const left = [
      handle.engine.getComponent(id, Shot),
      isEntityDormant(handle.engine, id),
      [active, available],
      [...log],
    ];
    let next: EntityId | undefined;
    const retry = thrown(() => {
      next = handle.engine.run(() => pool.acquire({ damage: 9 }));
    });
    expect([error, ...left, retry, next === id]).toEqual([
      "Error: p3 init boom",
      { damage: 50, speed: 50 },
      true,
      [0, 1],
      [],
      undefined,
      true,
    ]);
  }));

it("pool reuse in a chunk loop writes the pose before onReset", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const A = defineActor("p3-pose-pool-loop", Placed, () => {
      const idx = entityIndex(useEntityId());
      onReset(() => {
        const wasm = handle.bridge.engine();
        seen.push(
          `${wasm.get_entity_local_x?.(idx)},${wasm.get_entity_local_y?.(idx)} r=${wasm.get_entity_local_rotation?.(idx)}`,
        );
      });
    });
    const pool = await openPool(handle, A);
    const id = handle.engine.run(() => pool.acquire({ x: 10, y: 10, r: 0 }));
    await endLife(handle, pool, id);
    handle.engine.addComponent(handle.engine.createEntity(), Marker, { v: 0 });
    const query = handle.engine.run(() => useQuery([Marker]));
    let error: string | undefined;
    let insideLoop: string[] = [];
    for (const _chunk of query) {
      error = thrown(() => handle.engine.run(() => pool.acquire({ x: 700, y: 50, r: 0.5 })));
      insideLoop = [...seen];
      break;
    }
    expect([error, insideLoop]).toEqual([undefined, ["700,50 r=0.5"]]);
  }));

it("two engines: each pool reuse reads its own rows and pose", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const A = defineActor("p3-pose-pool-engines", Armed, () => {});
      const Def = defineActorPool(A, { size: 1 });
      const lives = [];
      for (const handle of [first, second]) {
        const pool = await openPool(handle, A, Def);
        const id = handle.engine.run(() => pool.acquire({ damage: 2 }));
        await endLife(handle, pool, id);
        lives.push({ handle, pool });
      }
      const reused = lives.map(({ handle, pool }, i) => ({
        handle,
        id: handle.engine.run(() => pool.acquire({ damage: 30 + i })),
      }));
      const seen: unknown[] = [];
      for (const { handle, id } of reused) {
        await handle.advance(1, STEP);
        seen.push([handle.engine.getComponent(id, Shot), node(handle, id)]);
      }
      expect(seen).toEqual([
        [{ damage: 30, speed: 7 }, "30,0 r=0.5"],
        [{ damage: 31, speed: 7 }, "31,0 r=0.5"],
      ]);
    }),
  ));
