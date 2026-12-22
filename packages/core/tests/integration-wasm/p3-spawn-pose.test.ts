/**
 * `set.at(x, y, rotation)` of a prefab `init`: the 2D pose of an actor spawn, written after the
 * rows and before the factory. Real WASM, public API only.
 */
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { PrefabSetter } from "../../src/actor/index";
import {
  defineActor,
  definePrefab,
  onStart,
  useActor,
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
