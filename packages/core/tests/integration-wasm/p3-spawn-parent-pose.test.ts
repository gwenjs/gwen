/** @file A spawn under `place.parent` reads its world pose in its factory. Real WASM, public API. */
import { expect, it } from "vitest";
import type { SpawnPlace } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import * as A from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle as Handle } from "./harness.js";

const STEP = 1 / 60;
const PI = Math.PI;
const Tag = defineComponent({
  name: "P3SpawnParentTag",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});
const Plain = A.definePrefab([Tag]);
const Deep = A.definePrefab([Tag], { init: (_: void, set) => set.at3d(0, 0, 0) });

const round = (n: number): number => Number(n.toFixed(3));
const pose = (x: number, y: number, rotation: number): string =>
  `${round(x)},${round(y)} r=${round(rotation)}`;

/** At 60 Hz the first frame seeds the 2D history. The default rate, 0, seeds none. */
async function withEngine(
  body: (handle: Handle) => Promise<void>,
  variant: "light" | "physics3d" = "light",
  maxEntities = 64,
): Promise<void> {
  const handle = await createRealEngine({ variant, maxEntities, physicsHz: 60 });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** A 2D actor whose factory, and `onReset`, log its world pose in `log`. */
const unit = (log: string[]) =>
  A.defineActor("p3-spawn-parent-unit", Plain, () => {
    const t = A.useTransform();
    const read = (): void => {
      const { x, y, rotation } = t.world;
      log.push(pose(x, y, rotation));
    };
    read();
    A.onReset(read);
  });

/** Installs a `unit` on `handle`. The returned `spawn` gives the id of a new one at `place`. */
async function units(handle: Handle) {
  const log: string[] = [];
  const Unit = unit(log);
  await handle.engine.use(Unit._plugin);
  const spawn = (place: SpawnPlace): EntityId =>
    handle.engine.run(() => A.useActor(Unit).spawn(place));
  return { log, Unit, spawn };
}

/** The `transform:2d` pose of each of `ids`, after one more frame. */
async function rendered(handle: Handle, ids: readonly EntityId[]): Promise<string[]> {
  const reader = handle.engine.inject("transform:2d");
  const refs = ids.map((id) => reader.track(id));
  await handle.advance(1, STEP);
  const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  return refs.map((ref) => (reader.read(ref, out) ? pose(out.x, out.y, out.rotation) : "none"));
}

/** Spawns at `places`, each under the one before it. Returns the factory reads and ids. */
async function chain(handle: Handle, places: readonly SpawnPlace[]) {
  const { log, spawn } = await units(handle);
  const ids: EntityId[] = [];
  for (const place of places) {
    const above = ids.at(-1);
    ids.push(spawn(above === undefined ? place : { ...place, parent: { entityId: above } }));
  }
  return { log, ids };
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

it("factory and onReset read the world pose", () =>
  withEngine(async (handle) => {
    await handle.advance(1, STEP);
    const { log, Unit, spawn } = await units(handle);
    const Pool = A.defineActorPool(Unit, { size: 1 });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => A.useActorPool(Pool));
    const ship = spawn({ at: [100, 100] });
    const place: SpawnPlace = { at: [5, -3], parent: { entityId: ship } };
    const id = pool.acquire(place);
    pool.release(id);
    await handle.advance(1, STEP);
    pool.acquire(place);
    expect(log).toEqual(["100,100 r=0", "105,97 r=0", "105,97 r=0"]);
  }));

it("grandparent", () =>
  withEngine(async (handle) => {
    await handle.advance(1, STEP);
    const { log, ids } = await chain(handle, [
      { at: [100, 100] },
      { at: [10, 20] },
      { at: [5, -3] },
    ]);
    const want = ["100,100 r=0", "110,120 r=0", "115,117 r=0"];
    expect(log).toEqual(want);
    expect(await rendered(handle, ids)).toEqual(want);
  }));

it("rotated and scaled parent", () =>
  withEngine(async (handle) => {
    await handle.advance(1, STEP);
    const { log, ids } = await chain(handle, [
      { at: [100, 100], rotation: PI / 2, scale: 2 },
      { at: [5, -3], rotation: 0.25 },
    ]);
    const want = ["100,100 r=1.571", "106,110 r=1.821"];
    expect(log).toEqual(want);
    expect(await rendered(handle, ids)).toEqual(want);
  }));

it("before the first frame", () =>
  withEngine(async (handle) => {
    const { log, ids } = await chain(handle, [
      { at: [100, 100] },
      { at: [10, 0], rotation: PI / 2, scale: 2 },
      { at: [5, -3], rotation: 0.25 },
    ]);
    const want = ["100,100 r=0", "110,100 r=1.571", "116,110 r=1.821"];
    expect(log).toEqual(want);
    expect(await rendered(handle, ids)).toEqual(want);
  }));

it("2D and 3D under a turned grandparent", async () => {
  for (const frames of [0, 2]) {
    await withEngine(async (handle) => {
      // `advance` starts the engine, even with 0 frames: the first run must not call it.
      if (frames > 0) await handle.advance(frames, STEP);
      const { log } = await chain(handle, [
        { at: [100, 100] },
        { at: [10, 0], rotation: PI / 2, scale: 2 },
        { at: [5, -3] },
      ]);
      const solid: number[][] = [];
      const Solid = A.defineActor("p3-spawn-parent-solid", Deep, () => {
        const { x, y, z, qz, scaleX } = A.useTransform3D().world;
        solid.push([x, y, z, qz, scaleX].map(round));
      });
      await handle.engine.use(Solid._plugin);
      handle.engine.run(() => {
        const solids = A.useActor(Solid);
        const top = solids.spawn(undefined, { at: [100, 100, 5] });
        const middle = solids.spawn(undefined, {
          at: [10, 0, 0],
          rotation: PI / 2,
          scale: 2,
          parent: { entityId: top },
        });
        solids.spawn(undefined, { at: [5, -3, 1], parent: { entityId: middle } });
      });
      expect(solid).toEqual([
        [100, 100, 5, 0, 1],
        [110, 100, 5, 0.707, 2],
        [116, 110, 7, 0.707, 2],
      ]);
      expect(log).toEqual(["100,100 r=0", "110,100 r=1.571", "116,110 r=1.571"]);
    }, "physics3d");
  }
});

it("no parent keeps its bridge calls", () =>
  withEngine(async (handle) => {
    await handle.advance(1, STEP);
    const { log, spawn } = await units(handle);
    const ship = spawn({ at: [100, 100] });
    const calls = exportCalls(handle, () => spawn({ at: [5, -3] }));
    spawn({ at: [5, -3], parent: { entityId: ship } });
    // Today's calls, the three reads of the factory included: no update, no snap, no history read.
    expect(calls).toEqual({
      add_entity_transform: 1,
      create_entity: 1,
      get_entity_world_rotation: 1,
      get_entity_world_x: 1,
      get_entity_world_y: 1,
      has_component: 1,
      has_entity_transform: 1,
      write_component_staged: 1,
    });
    expect(log).toEqual(["100,100 r=0", "5,-3 r=0", "105,97 r=0"]);
  }));

it("1000 spawns with no full update", () =>
  withEngine(
    async (handle) => {
      await handle.advance(1, STEP);
      const { log, spawn } = await units(handle);
      const ship = spawn({ at: [100, 100] });
      await handle.advance(1, STEP);
      log.length = 0;
      const calls = exportCalls(handle, () => {
        for (let i = 0; i < 1000; i += 1) spawn({ at: [5, -3], parent: { entityId: ship } });
      });
      const wrong = log.filter((read) => read !== "105,97 r=0").length;
      expect({ reads: log.length, wrong, updates: calls["update_transforms"] ?? 0 }).toEqual({
        reads: 1000,
        wrong: 0,
        updates: 0,
      });
    },
    "light",
    1100,
  ));

it("open chunk loop", () =>
  withEngine(async (handle) => {
    await handle.advance(1, STEP);
    const { log, spawn } = await units(handle);
    const ship = spawn({ at: [100, 100] });
    handle.engine.addComponent(handle.engine.createEntity(), Tag, { v: 0 });
    const query = handle.engine.run(() => useQuery([Tag]));
    let inside = -1;
    log.length = 0;
    for (const _chunk of query) {
      spawn({ at: [5, -3], parent: { entityId: ship } });
      inside = log.length;
      break;
    }
    expect({ inside, log }).toEqual({ inside: 0, log: ["105,97 r=0"] });
  }));

it("parent moved in the same tick", () =>
  withEngine(async (handle) => {
    const { log, spawn } = await units(handle);
    const Ship = A.defineLayout(() => ({ ship: A.placeGroup({ at: [100, 100] }) }));
    const { ship } = handle.engine.run(() => A.useLayout(Ship)).refs;
    await handle.advance(1, STEP);
    handle.engine.run(() => {
      ship.moveTo([200, 100]);
      spawn({ at: [5, -3], parent: ship });
    });
    expect(log).toEqual(["205,97 r=0"]);
  }));

it("next frame renders right", () =>
  withEngine(async (handle) => {
    await handle.advance(1, STEP);
    const { log, spawn } = await units(handle);
    const ship = spawn({ at: [100, 100] });
    const sibling = spawn({ at: [1, 1], parent: { entityId: ship } });
    await handle.advance(1, STEP);
    const child = spawn({ at: [5, -3], parent: { entityId: ship } });
    expect(log).toEqual(["100,100 r=0", "101,101 r=0", "105,97 r=0"]);
    expect(await rendered(handle, [ship, sibling, child])).toEqual(log);
  }));

it("two engines", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      await second.advance(1, STEP);
      const one = await units(first);
      const two = await units(second);
      const near = one.spawn({ at: [100, 100] });
      const far = two.spawn({ at: [300, 300] });
      one.spawn({ at: [5, -3], parent: { entityId: near } });
      two.spawn({ at: [5, -3], parent: { entityId: far } });
      expect([one.log, two.log]).toEqual([
        ["100,100 r=0", "105,97 r=0"],
        ["300,300 r=0", "305,297 r=0"],
      ]);
    }),
  ));

it("children add and placeActor", () =>
  withEngine(async (handle) => {
    await handle.advance(1, STEP);
    const { log, Unit } = await units(handle);
    const Anchor = A.defineActor("p3-spawn-parent-anchor", Plain, () => {});
    const kept: A.ChildrenHandle[] = [];
    const Owner = A.defineActor("p3-spawn-parent-owner", Plain, () => {
      kept.push(A.useChildren());
    });
    await handle.engine.use(Anchor._plugin);
    await handle.engine.use(Owner._plugin);
    handle.engine.run(() => {
      A.useActor(Owner).spawn();
      for (const children of kept) {
        const ship = children.add(Anchor, { at: [100, 100] });
        children.add(Unit, { at: [5, -3], parent: ship });
      }
    });
    const Fleet = A.defineLayout(() => {
      const group = A.placeGroup({ at: [200, 200] });
      return { placed: A.placeActor(Unit, { at: [5, -3], parent: group }) };
    });
    handle.engine.run(() => A.useLayout(Fleet));
    expect(log).toEqual(["105,97 r=0", "205,197 r=0"]);
  }));
