/** A pool reuse applies `place.parent`, 2D and 3D. Real WASM. */
import { expect, it } from "vitest";
import { GwenError, type SpawnPlace } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { ActorDefinition } from "../../src/actor/index";
import * as A from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle as Handle } from "./harness.js";

const STEP = 1 / 60;
const STILL = "q=0,0,0,1 s=1,1,1";
const ORIGIN = { x: 1, y: 2, z: 3 };
const Tag = defineComponent({ name: "P3ParentTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Plain = A.definePrefab([Tag]);
const Deep = A.definePrefab([Tag], {
  init: (p: typeof ORIGIN, set) => set.at3d(p.x, p.y, p.z),
});

/** A 2D actor whose factory sets the parent `home` returns, and logs `onReset` in `log`. */
const unit = (name: string, log?: string[], home?: () => EntityId | undefined) =>
  A.defineActor(name, Plain, () => {
    const t = A.useTransform();
    const parent = home?.();
    if (parent !== undefined) t.setParent(parent);
    A.onReset(() => log?.push(`${t.worldRaw.x},${t.worldRaw.y}`));
  });
const solid = (name: string) => A.defineActor(name, Deep, () => {});

async function withEngine(body: (handle: Handle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 512 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

async function openPool<Props, API>(
  handle: Handle,
  actor: ActorDefinition<Props, API>,
  size = 1,
  pool = A.defineActorPool(actor, { size }),
) {
  await handle.engine.use(actor._plugin);
  await handle.engine.use(pool.plugin);
  return handle.engine.run(() => A.useActorPool(pool));
}

/** Releases `ids` and runs the frame that flushes the releases. */
async function endLife(handle: Handle, pool: { release(id: EntityId): void }, ...ids: EntityId[]) {
  for (const id of ids) pool.release(id);
  await handle.advance(1, STEP);
}

/** A live parent with a 2D node at `x,0`. */
async function parentAt(handle: Handle, x: number): Promise<{ entityId: EntityId }> {
  const Anchor = unit(`p3-parent-anchor-${x}`);
  await handle.engine.use(Anchor._plugin);
  return { entityId: handle.engine.run(() => A.useActor(Anchor).spawn({ at: [x, 0] })) };
}

/** A live parent with a 3D node at `x,0,0`. The plugin of `Actor` is installed. */
function deepAt(handle: Handle, Actor: ReturnType<typeof solid>, x = 100): { entityId: EntityId } {
  return { entityId: handle.engine.run(() => A.useActor(Actor).spawn({ x, y: 0, z: 0 })) };
}

/** Whether `id` has a 2D parent, then its world position, as of the last frame. */
function under(handle: Handle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  return `${wasm.has_entity_parent?.(idx)} ${wasm.get_entity_world_x?.(idx)},${wasm.get_entity_world_y?.(idx)}`;
}

/** The world pose of the 3D node of `id`, to 4 decimals. */
function node3(handle: Handle, id: EntityId): string {
  const ptr = handle.bridge.allocSharedBuffer(40);
  const at = { ptr: () => ptr, length: () => 10 };
  const view = handle.engine.memory.view({ name: "p3-parent-node", type: "f32", ...at });
  try {
    handle.bridge.engine().transform3d_read_world?.(entityIndex(id), ptr);
    const v = Array.from(view.array, (n) => Number(n.toFixed(4)));
    return `${v.slice(0, 3)} q=${v.slice(3, 7)} s=${v.slice(7)}`;
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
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

it("reuse attaches before onReset", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const pool = await openPool(handle, unit("p3-parent-reset", seen));
    const far = await parentAt(handle, 100);
    const id = pool.acquire();
    await endLife(handle, pool, id);
    pool.acquire({ at: [1, 2], parent: far });
    expect(seen).toEqual(["101,2"]);
  }));

it("place parent lasts one life", () =>
  withEngine(async (handle) => {
    let fail = false;
    const Unit = A.defineActor("p3-parent-life", Plain, () => {
      A.onReset(() => {
        if (fail) throw new Error("p3 parent boom");
      });
    });
    const pool = await openPool(handle, Unit);
    const a = await parentAt(handle, 100);
    const b = await parentAt(handle, 200);
    const home = a.entityId;
    const kept = await openPool(
      handle,
      unit("p3-parent-kept", undefined, () => home),
    );
    const lost = await openPool(
      handle,
      unit("p3-parent-lost", undefined, () => home),
    );
    const seen: string[] = [];
    const look = async (id: EntityId): Promise<void> => {
      await handle.advance(1, STEP);
      seen.push(under(handle, id));
    };
    const again = async (from: typeof pool, id: EntityId, place?: SpawnPlace): Promise<void> => {
      await endLife(handle, from, id);
      from.acquire(place);
      await look(id);
    };

    const id = pool.acquire({ at: [1, 1], parent: a });
    await look(id);
    await again(pool, id, { at: [1, 1] });
    await again(pool, id, { at: [1, 1], parent: b });
    await again(pool, id);
    // An undone reuse still drops its parent in the next life.
    await endLife(handle, pool, id);
    fail = true;
    const thrown = codeOf(() => pool.acquire({ at: [1, 1], parent: a }));
    fail = false;
    pool.acquire({ at: [1, 1] });
    await look(id);
    // With no place parent, the parent of the factory stays.
    const own = kept.acquire();
    await look(own);
    await again(kept, own, { at: [2, 2] });
    await again(kept, own);
    // The limit: the factory replaced the place parent of the first acquire, then loses it.
    const taken = lost.acquire({ at: [1, 1], parent: b });
    await look(taken);
    await again(lost, taken, { at: [2, 2] });
    expect(thrown).toBe("Error: p3 parent boom");
    expect(seen.join(" | ")).toBe(
      "true 101,1 | false 1,1 | true 201,1 | false 0,0 | false 1,1 | " +
        "true 100,0 | true 102,2 | true 100,0 | true 101,1 | false 2,2",
    );
  }));

it("two engines, own place parents", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const home: EntityId[] = [];
      const Unit = unit("p3-parent-engines", undefined, () => home[0]);
      const Pool = A.defineActorPool(Unit, { size: 1 });
      const one = await openPool(first, Unit, 1, Pool);
      const two = await openPool(second, Unit, 1, Pool);
      const far = await parentAt(first, 100);
      const near = await parentAt(second, 100);
      const id = one.acquire({ at: [1, 1], parent: far });
      home.push(near.entityId);
      const other = two.acquire({ at: [1, 1] });
      await endLife(first, one, id);
      await endLife(second, two, other);
      one.acquire({ at: [2, 2] });
      two.acquire({ at: [2, 2] });
      await first.advance(1, STEP);
      await second.advance(1, STEP);
      // The same index on both engines: only the pool of the first may detach it.
      const same = entityIndex(id) === entityIndex(other);
      const seen = [same, under(first, id), under(second, other)];
      expect(seen).toEqual([true, "false 2,2", "true 102,2"]);
    }),
  ));

/** A destroyed entity, its index free or held by another entity now. */
function deadParent(handle: Handle, recycled: boolean): EntityId {
  const id = handle.engine.createEntity();
  handle.engine.destroyEntity(id);
  if (recycled) handle.engine.createEntity();
  return id;
}

const REFUSED = ["CORE:INVALID_PARENT", "", true, true];

/** Logs every callback a reuse runs. */
function listen(log: string[]): void {
  A.onReset(() => log.push("reset"));
  A.onEnable(() => log.push("enable"));
  A.onDisable(() => log.push("disable"));
  A.onRelease(() => log.push("release"));
}

/**
 * Reuses one slot under each bad parent. Per parent: the code, the callbacks run, whether the
 * counters stayed and whether the pose stayed. Then whether the slot is still the next one.
 */
async function refusals(
  handle: Handle,
  log: string[],
  pool: { release(id: EntityId): void; stats(): unknown; hooks: A.ActorPool<void, void>["hooks"] },
  take: (place?: SpawnPlace) => EntityId,
  pose: (id: EntityId) => string,
  ...more: (() => EntityId)[]
) {
  pool.hooks.hook("pool:acquire", () => void log.push("acquire"));
  const id = take();
  await endLife(handle, pool, id);
  const parents = [() => deadParent(handle, false), () => deadParent(handle, true), () => id];
  const seen = [...parents, ...more].map((make) => {
    const parent = { entityId: make() };
    log.length = 0;
    const stats = JSON.stringify(pool.stats());
    const before = pose(id);
    const code = codeOf(() => take({ at: [1, 1], parent }));
    return [code, log.join(), JSON.stringify(pool.stats()) === stats, pose(id) === before];
  });
  return [...seen, take() === id];
}

// Spare slots in both: a refused reuse that dropped its slot would make a new one.
it("bad 2D parent is refused", () =>
  withEngine(async (handle) => {
    const log: string[] = [];
    const Unit = A.defineActor("p3-parent-bad", Plain, () => listen(log));
    const pool = await openPool(handle, Unit, 8);
    const take = (place?: SpawnPlace): EntityId => pool.acquire(place);
    const seen = await refusals(handle, log, pool, take, (id) => under(handle, id));
    expect(seen).toEqual([REFUSED, REFUSED, REFUSED, true]);
  }));

it("bad 3D parent is refused", () =>
  withEngine(async (handle) => {
    const log: string[] = [];
    const Solid = A.defineActor("p3-parent-bad-3d", Deep, () => listen(log));
    const pool = await openPool(handle, Solid, 8);
    const take = (place?: SpawnPlace): EntityId => pool.acquire(ORIGIN, place);
    // Alive, with no 3D node.
    const nodeless = (): EntityId => handle.engine.createEntity();
    const seen = await refusals(handle, log, pool, take, (id) => node3(handle, id), nodeless);
    expect(seen).toEqual([REFUSED, REFUSED, REFUSED, REFUSED, true]);
  }));

it("3D parent lasts one life", () =>
  withEngine(async (handle) => {
    const Solid = solid("p3-parent-3d");
    const solids = await openPool(handle, Solid);
    const id = solids.acquire(ORIGIN);
    const seen: string[] = [];
    // Under the parent, then no place: a root again.
    for (const place of [{ parent: deepAt(handle, Solid) }, undefined]) {
      await endLife(handle, solids, id);
      solids.acquire(ORIGIN, place);
      seen.push(node3(handle, id));
    }
    expect(seen).toEqual([`101,2,3 ${STILL}`, `1,2,3 ${STILL}`]);
  }));

/** Runs `body` inside an open chunk loop: what it spawns exists when the loop ends. */
function inChunkLoop(handle: Handle, body: () => void): void {
  handle.engine.addComponent(handle.engine.createEntity(), Tag, { v: 0 });
  const query = handle.engine.run(() => useQuery([Tag]));
  for (const _chunk of query) {
    handle.engine.run(body);
    break;
  }
}

it("loop parent attaches at loop end", () =>
  withEngine(async (handle) => {
    const resets: string[] = [];
    const near = await parentAt(handle, 100);
    // The factory parents the first spawn only.
    const home = [near.entityId];
    const Unit = unit("p3-parent-loop", resets, () => home.shift());
    const Solid = solid("p3-parent-loop-3d");
    const pool = await openPool(handle, Unit, 3);
    const solids = await openPool(handle, Solid, 3);
    const near3 = deepAt(handle, Solid);
    // In each pool: a slot with a parent of its own, one with none, one that had a place parent.
    const ids = [pool.acquire(), pool.acquire(), pool.acquire({ at: [1, 1], parent: near })];
    const own = solids.acquire(ORIGIN);
    handle.bridge.engine().transform3d_set_parent?.(entityIndex(own), entityIndex(near3.entityId));
    const deeps = [own, solids.acquire(ORIGIN), solids.acquire(ORIGIN, { parent: near3 })];
    await endLife(handle, pool, ...ids);
    await endLife(handle, solids, ...deeps);
    const inside: string[] = [];
    inChunkLoop(handle, () => {
      const far = { entityId: A.useActor(Unit).spawn({ at: [500, 0] }) };
      const far3 = deepAt(handle, Solid, 500);
      for (let i = 0; i < 3; i += 1) {
        pool.acquire({ at: [7, 7], parent: far });
        solids.acquire(ORIGIN, { at: [7, 7], parent: far3 });
      }
      inside.push(...deeps.map((deep) => node3(handle, deep)));
    });
    await handle.advance(1, STEP);
    expect([resets, inside]).toEqual([Array(3).fill("7,7"), Array(3).fill(`7,7,0 ${STILL}`)]);
    expect([ids.map((id) => under(handle, id)), deeps.map((id) => node3(handle, id))]).toEqual([
      Array(3).fill("true 507,7"),
      Array(3).fill(`507,7,0 ${STILL}`),
    ]);
  }));

it("undone reuse attaches nothing", () =>
  withEngine(async (handle) => {
    let fail = false;
    let adopt: (id: EntityId) => void = () => {};
    const Unit = A.defineActor("p3-parent-undone", Plain, () => {
      A.onReset(() => {
        if (fail) throw new Error("p3 parent boom");
      });
    });
    const Owner = A.defineActor("p3-parent-owner", Plain, () => {
      const children = A.useChildren();
      adopt = (entityId) => children.adopt({ entityId, api: undefined, moveTo() {}, despawn() {} });
    });
    const pool = await openPool(handle, Unit, 4);
    await handle.engine.use(Owner._plugin);
    const other = await parentAt(handle, 100);
    const owner = handle.engine.run(() => A.useActor(Owner).spawn());
    const first = [pool.acquire(), pool.acquire(), pool.acquire(), pool.acquire()];
    await endLife(handle, pool, ...first);
    const ids: EntityId[] = [];
    inChunkLoop(handle, () => {
      const far = { entityId: A.useActor(Unit).spawn({ at: [500, 0] }) };
      const undone = (): void => {
        fail = true;
        codeOf(() => pool.acquire({ at: [1, 1], parent: far }));
        fail = false;
      };
      undone();
      ids.push(pool.acquire({ at: [5, 5] }));
      undone();
      ids.push(pool.acquire({ at: [5, 5], parent: other }));
      // Released in the same loop by the owner that despawns, then taken again.
      const back = pool.acquire({ at: [1, 1], parent: far });
      adopt(back);
      A.useActor(Owner).despawn(owner);
      ids.push(pool.acquire({ at: [5, 5] }));
      // No later acquire takes this one.
      undone();
    });
    await handle.advance(1, STEP);
    const left = first.filter((id) => !ids.includes(id));
    expect([
      ids.map((id) => under(handle, id)),
      left.map((id) => handle.bridge.engine().has_entity_parent?.(entityIndex(id))),
    ]).toEqual([["false 5,5", "true 105,5", "false 5,5"], [false]]);
  }));

it("bare parent poses as a fresh spawn", () =>
  withEngine(async (handle) => {
    const resets: string[] = [];
    const Unit = unit("p3-parent-bare", resets);
    const pool = await openPool(handle, Unit);
    const near = await parentAt(handle, 100);
    const home = near.entityId;
    const homed = await openPool(
      handle,
      unit("p3-parent-bare-homed", resets, () => home),
    );
    // Alive, with no 2D node.
    const parent = { entityId: handle.engine.createEntity() };
    const id = pool.acquire({ at: [1, 1], parent: near });
    const own = homed.acquire({ at: [1, 1] });
    await endLife(handle, pool, id);
    await endLife(handle, homed, own);
    const fresh = handle.engine.run(() => A.useActor(Unit).spawn({ at: [7, 7], parent }));
    pool.acquire({ at: [7, 7], parent });
    homed.acquire({ at: [7, 7], parent });
    await handle.advance(1, STEP);
    const after = [fresh, id, own].map((entity) => under(handle, entity));
    expect(resets).toEqual(["7,7", "7,7"]);
    expect(after).toEqual(["true 7,7", "true 7,7", "true 7,7"]);
  }));
