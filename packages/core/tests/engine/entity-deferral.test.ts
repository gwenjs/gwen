/**
 * The deferral side of the entity store, tested on its own over a real light bridge.
 * The mirror and the queue are the real ones. The entry's counters are test state.
 */

import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "../../src/node";
import type { GwenEngine } from "../../src/engine/types/engine";
import { CoreErrorCodes } from "../../src/errors.generated";
import { GwenWasmError } from "../../src/core/error-classes/wasm";
import {
  createEntityDeferral,
  type EntityDeferralBridge,
  type EntityDeferralDeps,
} from "../../src/engine/entity-deferral";
import { EntityIdMirror } from "../../src/engine/entity-id-mirror";
import { EntityOpQueue, OP_CREATE, OP_DESTROY } from "../../src/engine/entity-op-queue";
import { createEntityId, type EntityId } from "../../src/types/entity";

const MAX = 8;
const engines: GwenEngine[] = [];

afterEach(async () => {
  const pending = engines.splice(0);
  for (const engine of pending) await engine.stop();
});

/** One engine, one deferral over it, and the state the entry would own. */
async function open(wrap?: (bridge: EntityDeferralBridge) => EntityDeferralBridge) {
  const engine = await createEngine({ maxEntities: MAX });
  engines.push(engine);
  const bridge = engine.inject("wasm:bridge");
  const mirror = new EntityIdMirror(MAX);
  const queue = new EntityOpQueue();
  const state = {
    loop: true,
    slots: [] as number[],
    bumps: [] as number[],
    rows: new Uint16Array(MAX),
    destroyed: [] as EntityId[],
    spawned: [] as EntityId[],
    bulk: [] as { spawned: number[]; generations: number[] }[],
    faults: [] as GwenWasmError[],
    hookCounts: { entitySpawn: 0 },
  };
  const deps: EntityDeferralDeps = {
    maxEntities: MAX,
    bridge: wrap === undefined ? bridge : wrap(bridge),
    mirror,
    queue,
    open: () => state.loop,
    noteSlot: (index) => {
      state.slots.push(index);
    },
    bumpAlive: (count) => {
      state.bumps.push(count);
    },
    clearRows: (index) => {
      state.rows[index] = 0;
    },
    emitDestroy: (id) => {
      state.destroyed.push(id);
      return "destroy-result";
    },
    emitSpawn: (id) => {
      state.spawned.push(id);
    },
    emitBulkSpawn: (spawned, generations) => {
      state.bulk.push({ spawned: Array.from(spawned), generations: Array.from(generations) });
    },
    hookCounts: state.hookCounts,
    reportInconsistent: (error) => {
      state.faults.push(error);
    },
  };
  const deferral = createEntityDeferral(deps);
  return { engine, bridge, mirror, queue, state, deferral };
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

describe("createEntityDeferral", () => {
  it("reserveCreate defers only inside an open loop", async () => {
    const { bridge, queue, state, deferral } = await open((real) => ({
      ...real,
      createEntity: () => {
        seen.push(deferral.reserveCreate());
        return real.createEntity();
      },
    }));
    const seen: ({ index: number; generation: number } | undefined)[] = [];

    state.loop = false;
    expect(deferral.reserveCreate()).toBeUndefined();
    expect(queue.count).toBe(0);

    state.loop = true;
    expect(deferral.reserveCreate()).toEqual({ index: 0, generation: 0 });
    expect(deferral.reserveCreate()).toEqual({ index: 1, generation: 0 });
    expect(queue.count).toBe(2);
    expect(queue.kindAt(0)).toBe(OP_CREATE);
    expect(queue.kindAt(1)).toBe(OP_CREATE);
    expect(state.slots).toEqual([0, 1]);

    // A landing call is not queued again, even with a loop open.
    deferral.applyCreate(0, 0);
    expect(seen).toEqual([undefined]);
    expect(queue.count).toBe(2);
    expect(bridge.isAlive(0, 0)).toBe(true);
  });

  it("reserveCreate throws the entity limit at capacity and not below", async () => {
    const { queue, deferral } = await open();

    for (let taken = 0; taken < MAX; taken += 1) {
      expect(deferral.reserveCreate()).toEqual({ index: taken, generation: 0 });
    }
    expect(queue.count).toBe(MAX);

    const error = caught(() => deferral.reserveCreate());
    expect(error).toBeInstanceOf(GwenWasmError);
    expect(error).toMatchObject({
      code: CoreErrorCodes.ENTITY_LIMIT_REACHED,
      exportName: "create_entity",
    });
    expect(error instanceof Error ? error.message : "").toContain("Entity limit reached: 8");
    expect(queue.count).toBe(MAX);
  });

  it("reserveBulkSpawn past capacity frees the slots it took", async () => {
    const { queue, deferral } = await open();
    for (let taken = 0; taken < MAX - 2; taken += 1) deferral.reserveCreate();
    const before = queue.count;

    const error = caught(() => deferral.reserveBulkSpawn(new Float32Array(8), new Float32Array(4)));
    expect(error).toBeInstanceOf(GwenWasmError);
    expect(error).toMatchObject({
      code: CoreErrorCodes.ENTITY_LIMIT_REACHED,
      exportName: "bulk_spawn_with_transforms",
    });
    expect(queue.count).toBe(before);

    // The two slots the failed call took are free again: exactly two reserves succeed.
    expect(deferral.reserveCreate()).toEqual({ index: MAX - 1, generation: 1 });
    expect(deferral.reserveCreate()).toEqual({ index: MAX - 2, generation: 1 });
    expect(caught(() => deferral.reserveCreate())).toMatchObject({
      code: CoreErrorCodes.ENTITY_LIMIT_REACHED,
    });
  });

  it("reserveDestroy refuses a stale generation and clears the rows", async () => {
    const { queue, state, deferral } = await open();
    const live = deferral.reserveCreate();
    if (live === undefined) throw new Error("no reservation");
    state.rows[live.index] = 3;
    const queued = queue.count;

    expect(deferral.reserveDestroy(live.index, live.generation + 1)).toBe(false);
    expect(state.rows[live.index]).toBe(3);
    expect(queue.count).toBe(queued);

    expect(deferral.reserveDestroy(live.index, live.generation)).toBe(true);
    expect(state.rows[live.index]).toBe(0);
    expect(queue.count).toBe(queued + 1);
    expect(queue.kindAt(queued)).toBe(OP_DESTROY);

    // The slot is gone: the same id is now stale.
    expect(deferral.reserveDestroy(live.index, live.generation)).toBe(false);
    expect(queue.count).toBe(queued + 1);
  });

  it("a landing create with another id reports the storage fault once", async () => {
    const { state, deferral } = await open();

    const error = caught(() => deferral.applyCreate(5, 0));

    expect(error).toBeInstanceOf(GwenWasmError);
    expect(error).toMatchObject({
      code: CoreErrorCodes.STORAGE_INCONSISTENT,
      exportName: "create_entity",
    });
    expect(error instanceof Error ? error.message : "").toContain(
      "Storage inconsistent: site defer-create",
    );
    expect(state.faults).toHaveLength(1);
    expect(state.faults[0]).toBe(error);
    expect(state.bumps).toEqual([]);
  });

  it("applyDestroy and applyBulkSpawn bump the alive epoch and emit", async () => {
    const destroyed = await open();
    const created = destroyed.bridge.createEntity();
    expect(destroyed.deferral.applyDestroy(created.index, created.generation)).toBe(
      "destroy-result",
    );
    expect(destroyed.state.bumps).toEqual([1]);
    expect(destroyed.state.destroyed).toEqual([createEntityId(created.index, created.generation)]);

    const quiet = await open();
    quiet.deferral.applyBulkSpawn(
      new Float32Array(4),
      new Float32Array(2),
      new Uint32Array([0, 1]),
      new Uint32Array([0, 0]),
    );
    expect(quiet.state.bumps).toEqual([2]);
    expect(quiet.state.slots).toEqual([0, 1]);
    expect(quiet.state.bulk).toEqual([]);

    const loud = await open();
    loud.state.hookCounts.entitySpawn = 1;
    loud.deferral.applyBulkSpawn(
      new Float32Array(4),
      new Float32Array(2),
      new Uint32Array([0, 1]),
      new Uint32Array([0, 0]),
    );
    expect(loud.state.bumps).toEqual([2]);
    expect(loud.state.bulk).toEqual([{ spawned: [0, 1], generations: [0, 0] }]);
  });

  it("landing is true during a landing call and false after a throw", async () => {
    const seen: boolean[] = [];
    const { state, deferral } = await open((real) => ({
      ...real,
      createEntity: () => {
        seen.push(deferral.landing);
        return real.createEntity();
      },
      deleteEntity: () => {
        seen.push(deferral.landing);
        throw new GwenWasmError(
          CoreErrorCodes.STORAGE_INCONSISTENT,
          "boom",
          "delete_entity",
          undefined,
        );
      },
    }));

    expect(deferral.landing).toBe(false);
    deferral.applyCreate(0, 0);
    expect(seen).toEqual([true]);
    expect(deferral.landing).toBe(false);

    expect(caught(() => deferral.applyDestroy(0, 0))).toMatchObject({
      exportName: "delete_entity",
    });
    expect(seen).toEqual([true, true]);
    expect(deferral.landing).toBe(false);
    expect(state.destroyed).toEqual([]);
  });
});
