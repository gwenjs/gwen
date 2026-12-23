/**
 * @file With no 2D history, a spawn under a parent and a pool reuse recompute their parent chain
 * and their subtree only: no full `update_transforms`. Real WASM, public API.
 */
import { expect, it } from "vitest";
import type { SpawnPlace } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import * as A from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle as Handle } from "./harness.js";

const STEP = 1 / 60;
const PI = Math.PI;
const Tag = defineComponent({
  name: "P3SpawnChainTag",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});
const Plain = A.definePrefab([Tag]);

const round = (n: number): number => Number(n.toFixed(3));

interface Pose {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

const pose = ({ x, y, rotation, scaleX, scaleY }: Pose): string =>
  `${round(x)},${round(y)} r=${round(rotation)} s=${round(scaleX)},${round(scaleY)}`;

/** At 60 Hz the first frame seeds the 2D history. At 0 Hz only a tracked ref does. */
async function withEngine(
  body: (handle: Handle) => Promise<void>,
  physicsHz = 60,
  maxEntities = 64,
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities, physicsHz });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/**
 * Installs a 2D actor whose factory, and `onReset`, log its world pose in `log`. The returned
 * `spawn` gives the id of a new one at `place`. It does not start the engine.
 */
async function units(handle: Handle) {
  const log: string[] = [];
  const Unit = A.defineActor("p3-spawn-chain-unit", Plain, () => {
    const t = A.useTransform();
    const read = (): void => {
      log.push(pose(t.world));
    };
    read();
    A.onReset(read);
  });
  await handle.engine.use(Unit._plugin);
  const spawn = (place: SpawnPlace): EntityId =>
    handle.engine.run(() => A.useActor(Unit).spawn(place));
  return { log, Unit, spawn };
}

const under = (entityId: EntityId, place: SpawnPlace): SpawnPlace => ({
  ...place,
  parent: { entityId },
});

/** The `transform:2d` refs of `ids`, and a reader of their poses. */
function tracked(handle: Handle, ids: readonly EntityId[]): () => string[] {
  const reader = handle.engine.inject("transform:2d");
  const refs = ids.map((id) => reader.track(id));
  const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  return () => refs.map((ref) => (reader.read(ref, out) ? pose(out) : "none"));
}

/** The `transform:2d` pose of each of `ids`, after one more frame. */
async function rendered(handle: Handle, ids: readonly EntityId[]): Promise<string[]> {
  const read = tracked(handle, ids);
  await handle.advance(1, STEP);
  return read();
}

type Counts = Record<string, number>;

const isRecord = (value: unknown): value is object => typeof value === "object" && value !== null;

/** The calls of each export of the real wasm engine during `body`. */
function exportCalls(handle: Handle, body: () => void): Counts {
  const proto: unknown = Object.getPrototypeOf(handle.bridge.engine());
  if (!isRecord(proto)) throw new TypeError("the wasm engine has no prototype");
  const counts: Counts = {};
  const originals = new Map<string, PropertyDescriptor>();
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === "constructor") continue;
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    const original: unknown = descriptor?.value;
    if (descriptor === undefined || typeof original !== "function") continue;
    originals.set(name, descriptor);
    Object.defineProperty(proto, name, {
      ...descriptor,
      value(this: object, ...args: unknown[]): unknown {
        counts[name] = (counts[name] ?? 0) + 1;
        const result: unknown = original.apply(this, args);
        return result;
      },
    });
  }
  try {
    body();
  } finally {
    for (const [name, descriptor] of originals) Object.defineProperty(proto, name, descriptor);
  }
  return counts;
}

/** The full updates during `body`. */
const fullUpdates = (handle: Handle, body: () => void): number =>
  exportCalls(handle, body)["update_transforms"] ?? 0;

/** 1000 spawns under `ship`: the factory reads, the wrong ones, and the full updates. */
function thousandUnder(
  handle: Handle,
  log: string[],
  spawn: (place: SpawnPlace) => EntityId,
  ship: EntityId,
) {
  log.length = 0;
  const updates = fullUpdates(handle, () => {
    for (let i = 0; i < 1000; i += 1) spawn(under(ship, { at: [5, -3] }));
  });
  const wrong = log.filter((read) => read !== "105,97 r=0 s=1,1").length;
  return { reads: log.length, wrong, updates };
}

it("1000 spawns before the first frame", () =>
  withEngine(
    async (handle) => {
      const { log, spawn } = await units(handle);
      const ids: EntityId[] = [];
      const root = exportCalls(handle, () => ids.push(spawn({ at: [100, 100] })));
      const [ship] = ids;
      if (ship === undefined) throw new TypeError("no ship");
      expect({
        snaps: root["transform_history_snap"] ?? 0,
        updates: root["update_transforms"] ?? 0,
      }).toEqual({ snaps: 0, updates: 0 });
      expect(thousandUnder(handle, log, spawn, ship)).toEqual({
        reads: 1000,
        wrong: 0,
        updates: 0,
      });
    },
    60,
    1100,
  ));

it("1000 spawns with no history after 2 frames", () =>
  withEngine(
    async (handle) => {
      const { log, spawn } = await units(handle);
      const ship = spawn({ at: [100, 100] });
      await handle.advance(2, STEP);
      const spawns = thousandUnder(handle, log, spawn, ship);
      const history = handle.bridge.engine().transform_history_ptr?.(0);
      expect({ ...spawns, history }).toEqual({ reads: 1000, wrong: 0, updates: 0, history: 0 });
    },
    0,
    1100,
  ));

it("pool reuse with no history", () =>
  withEngine(async (handle) => {
    const { log, Unit, spawn } = await units(handle);
    const Pool = A.defineActorPool(Unit, { size: 1 });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => A.useActorPool(Pool));
    const ship = spawn({ at: [100, 100] });
    pool.release(pool.acquire(under(ship, { at: [5, -3] })));
    // The release lands at the end of a frame. At 0 Hz with no tracked ref, it commits nothing.
    await handle.advance(1, STEP);
    log.length = 0;
    const updates = fullUpdates(handle, () => {
      pool.acquire(under(ship, { at: [7, 2] }));
    });
    const history = handle.bridge.engine().transform_history_ptr?.(0);
    expect({ log, updates, history }).toEqual({
      log: ["107,102 r=0 s=1,1"],
      updates: 0,
      history: 0,
    });
  }, 0));

it("chain before the first frame", () =>
  withEngine(async (handle) => {
    const { log, spawn } = await units(handle);
    const ids: EntityId[] = [];
    const updates = fullUpdates(handle, () => {
      const grand = spawn({ at: [100, 100] });
      const parent = spawn(under(grand, { at: [10, 0], rotation: PI / 2, scale: [2, 3] }));
      const child = spawn(under(parent, { at: [5, -3], rotation: 0.25 }));
      ids.push(grand, parent, child);
    });
    const want = [
      "100,100 r=0 s=1,1",
      "110,100 r=1.571 s=2,3",
      // The local [5, -3], scaled to [10, -9], then turned a quarter: [9, 10]. The uneven scale
      // shears the turned child: r = PI/2 + atan(1.5 tan 0.25), s = the lengths of its two axes.
      "119,110 r=1.937 s=2.075,2.949",
    ];
    expect({ log, updates }).toEqual({ log: want, updates: 0 });
    expect(await rendered(handle, ids)).toEqual(want);
  }));

it("parent moved before the first frame", () =>
  withEngine(async (handle) => {
    const { log, spawn } = await units(handle);
    const Ship = A.defineLayout(() => ({ ship: A.placeGroup({ at: [100, 100] }) }));
    const { ship } = handle.engine.run(() => A.useLayout(Ship)).refs;
    const ids: EntityId[] = [];
    const updates = fullUpdates(handle, () => {
      handle.engine.run(() => {
        ship.moveTo([200, 100]);
        ids.push(spawn({ at: [5, -3], parent: ship }));
      });
    });
    const want = ["205,97 r=0 s=1,1"];
    expect({ log, updates }).toEqual({ log: want, updates: 0 });
    expect(await rendered(handle, ids)).toEqual(want);
  }));

it("relatives of a refreshed ancestor", async () => {
  // Before the first frame every node is dirty. After 2 frames at 0 Hz they are all clean.
  for (const { physicsHz, frames } of [
    { physicsHz: 60, frames: 0 },
    { physicsHz: 0, frames: 2 },
  ]) {
    await withEngine(async (handle) => {
      const { log, spawn } = await units(handle);
      const Ship = A.defineLayout(() => ({ ship: A.placeGroup({ at: [100, 100] }) }));
      const { ship } = handle.engine.run(() => A.useLayout(Ship)).refs;
      const middle = spawn({ at: [10, 0], parent: ship });
      const sibling = spawn(under(middle, { at: [1, 1] }));
      const other = spawn({ at: [0, 5], parent: ship });
      if (frames > 0) await handle.advance(frames, STEP);
      log.length = 0;
      const ids: EntityId[] = [];
      const updates = fullUpdates(handle, () => {
        handle.engine.run(() => ship.moveTo([200, 100]));
        ids.push(spawn(under(middle, { at: [5, -3] })));
      });
      expect({ log, updates }).toEqual({ log: ["215,97 r=0 s=1,1"], updates: 0 });
      expect(await rendered(handle, [middle, sibling, other, ...ids])).toEqual([
        "210,100 r=0 s=1,1",
        "211,101 r=0 s=1,1",
        "200,105 r=0 s=1,1",
        "215,97 r=0 s=1,1",
      ]);
    }, physicsHz);
  }
});

it("first two frames after a load", () =>
  withEngine(async (handle) => {
    const { spawn } = await units(handle);
    const ids: EntityId[] = [];
    const updates = fullUpdates(handle, () => {
      const grand = spawn({ at: [100, 100] });
      const parent = spawn(under(grand, { at: [10, 0], rotation: PI / 2, scale: 2 }));
      const child = spawn(under(parent, { at: [5, -3] }));
      ids.push(grand, parent, child);
    });
    expect(updates).toBe(0);
    const read = tracked(handle, ids);
    const frames: { between: boolean; poses: string[] }[] = [];
    handle.engine.hooks.hook("engine:render", (alpha: number) => {
      frames.push({ between: alpha > 0 && alpha < 1, poses: read() });
    });
    // One step and a half, then one step: each render falls between two steps.
    await handle.advance(1, STEP * 1.5);
    await handle.advance(1, STEP);
    const poses = ["100,100 r=0 s=1,1", "110,100 r=1.571 s=2,2", "116,110 r=1.571 s=2,2"];
    expect(frames).toEqual([
      { between: true, poses },
      { between: true, poses },
    ]);
  }));

it("engines with and without a history", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      await first.advance(1, STEP);
      const one = await units(first);
      const two = await units(second);
      const near = one.spawn({ at: [100, 100] });
      const far = two.spawn({ at: [300, 300] });
      const withHistory = fullUpdates(first, () => one.spawn(under(near, { at: [5, -3] })));
      const without = fullUpdates(second, () => two.spawn(under(far, { at: [5, -3] })));
      expect({ logs: [one.log, two.log], updates: [withHistory, without] }).toEqual({
        logs: [
          ["100,100 r=0 s=1,1", "105,97 r=0 s=1,1"],
          ["300,300 r=0 s=1,1", "305,297 r=0 s=1,1"],
        ],
        updates: [0, 0],
      });
    }),
  ));
