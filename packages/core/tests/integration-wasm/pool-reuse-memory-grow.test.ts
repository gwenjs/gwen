/**
 * Pool reuse after a WASM memory growth. Real WASM, public actor API.
 * The row writer used to cache the staging DataView once at bind: a `memory.grow` detached its
 * buffer and the next reuse threw a TypeError.
 */
import { describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index.js";
import { defineComponent, Types } from "../../src/index.js";
import type { EntityId } from "../../src/types/entity.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Shot = defineComponent({
  name: "PoolGrowShot",
  schema: { damage: Types.f32, speed: Types.f32 },
  defaults: { damage: 1, speed: 1 },
});

/** Grow the wasm memory until its byteLength moves. The trigger only; the subject is the reuse. */
function growMemory(handle: RealEngineHandle): number {
  const memory = handle.bridge.getLinearMemory();
  if (memory === null) throw new Error("wasm memory unavailable");
  const before = memory.buffer.byteLength;
  let after = before;
  for (let bytes = 1 << 20; after <= before && bytes <= 64 * 1024 * 1024; bytes *= 2) {
    expect(handle.bridge.allocSharedBuffer(bytes)).not.toBe(0);
    after = handle.bridge.getLinearMemory()?.buffer.byteLength ?? 0;
  }
  return after - before;
}

type Pool = { acquire(): EntityId; release(id: EntityId): void };

async function openPool(handle: RealEngineHandle, name: string): Promise<Pool> {
  const Bullet = defineActor(
    name,
    definePrefab([{ def: Shot, defaults: { speed: 7 } }]),
    () => ({}),
  );
  await handle.engine.use(Bullet._plugin);
  const Def = defineActorPool(Bullet, { size: 1 });
  await handle.engine.use(Def.plugin);
  return handle.engine.run(() => useActorPool(Def));
}

/** One life: acquire, dirty the row, release, flush the release. */
async function dirtyLife(handle: RealEngineHandle, pool: Pool): Promise<void> {
  const id = pool.acquire();
  handle.engine.addComponent(id, Shot, { damage: 50, speed: 50 });
  pool.release(id);
  await handle.advance(1, STEP);
}

/** What the reuse threw, and the Shot row it left. The slot goes back to the pool. */
async function reuse(handle: RealEngineHandle, pool: Pool) {
  let thrown: string | undefined;
  let row: unknown;
  let id: EntityId | undefined;
  try {
    id = pool.acquire();
    row = handle.engine.getComponent(id, Shot);
  } catch (error) {
    thrown = String(error);
  }
  if (id !== undefined) pool.release(id);
  await handle.advance(1, STEP);
  return { thrown, row };
}

const DEFAULTS = { thrown: undefined, row: { damage: 1, speed: 7 } };

async function growThenReuse(debug: boolean, growths: number, name: string): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64, debug });
  try {
    const pool = await openPool(handle, name);
    // Two lives: the second reuse binds the row writer.
    for (let life = 0; life < 2; life += 1) await dirtyLife(handle, pool);
    for (let growth = 0; growth < growths; growth += 1) {
      expect(growMemory(handle)).toBeGreaterThan(0);
      expect(await reuse(handle, pool)).toEqual(DEFAULTS);
      await dirtyLife(handle, pool);
    }
  } finally {
    await handle.dispose();
  }
}

describe("pool reuse after memory.grow", () => {
  it("a reuse after one memory.grow writes the row on a prod engine", async () => {
    await growThenReuse(false, 1, "pool-grow-one-prod");
  });

  it("a reuse after one memory.grow writes the row on a dev engine", async () => {
    await growThenReuse(true, 1, "pool-grow-one-dev");
  });

  it("a reuse after two memory.grow writes the row on a prod engine", async () => {
    await growThenReuse(false, 2, "pool-grow-two-prod");
  });

  it("a reuse after two memory.grow writes the row on a dev engine", async () => {
    await growThenReuse(true, 2, "pool-grow-two-dev");
  });
});

describe("pool reuse with init after memory.grow", () => {
  it("a reuse after memory.grow writes the init patch", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const Armed = definePrefab([{ def: Shot, defaults: { speed: 7 } }], {
        init: (p: { damage: number }, set) => set(Shot, { damage: p.damage }),
      });
      const Bullet = defineActor("pool-grow-init", Armed, () => ({}));
      await handle.engine.use(Bullet._plugin);
      const Def = defineActorPool(Bullet, { size: 1 });
      await handle.engine.use(Def.plugin);
      const pool = handle.engine.run(() => useActorPool(Def));
      // Two lives: the second reuse binds the row writer.
      for (const damage of [2, 3]) {
        const id = pool.acquire({ damage });
        pool.release(id);
        await handle.advance(1, STEP);
      }
      expect(growMemory(handle)).toBeGreaterThan(0);

      const id = pool.acquire({ damage: 9 });
      expect(handle.engine.getComponent(id, Shot)).toEqual({ damage: 9, speed: 7 });
    } finally {
      await handle.dispose();
    }
  });
});
