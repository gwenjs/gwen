/**
 * @file A pool reuse whose `init` writes a component the previous life removed throws and writes
 * nothing. The slot is kept. Real WASM, public API only.
 */
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { isEntityDormant } from "../../src/engine/entity-dormancy";
import type { EntityId } from "../../src/types/entity.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDisable,
  onEnable,
  onRelease,
  onReset,
  useActor,
  useActorPool,
  useEntityId,
  useTransform,
} from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const CODE = "CORE:PREFAB_SET_UNKNOWN_COMPONENT";

const Tag = defineComponent({
  name: "PoolRemovedTag",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});
const Vel = defineComponent({
  name: "PoolRemovedVel",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

interface Start {
  tag: number;
  /** Absent: `init` does not write `Vel`. */
  vel?: number;
  at: number;
}

const LIFE_1: Start = { tag: 1, vel: 1, at: 10 };
const REFUSED: Start = { tag: 5, vel: 5, at: 50 };

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The code of what `fn` threw. `undefined` when it threw nothing. */
function codeOf(fn: () => unknown): string | undefined {
  const error = thrownBy(fn);
  return error instanceof GwenError ? error.code : undefined;
}

/** One actor and pool definition. `sets` gets the `set` of every `init` call, `log` every callback. */
function definition(name: string) {
  const sets: unknown[] = [];
  const log: string[] = [];
  const poses = new Map<EntityId, () => string>();
  const prefab = definePrefab([Tag, Vel], {
    init: (p: Start, set) => {
      sets.push(set);
      set(Tag, { v: p.tag });
      if (p.vel !== undefined) set(Vel, { x: p.vel });
      set.at(p.at, p.at);
    },
  });
  const Unit = defineActor(name, prefab, () => {
    const t = useTransform();
    poses.set(useEntityId(), () => `${t.worldRaw.x},${t.worldRaw.y}`);
    onReset(() => log.push("onReset"));
    onEnable(() => log.push("onEnable"));
    onDisable(() => log.push("onDisable"));
    onRelease(() => log.push("onRelease"));
  });
  const Pool = defineActorPool(Unit, { size: 1 });
  return { Unit, Pool, sets, log, poses };
}

/** Installs `built` on `handle` and returns its pool. */
async function install(handle: RealEngineHandle, built: ReturnType<typeof definition>) {
  await handle.engine.use(built.Unit._plugin);
  await handle.engine.use(built.Pool.plugin);
  const pool = handle.engine.run(() => useActorPool(built.Pool));
  pool.hooks.hook("pool:acquire", () => {
    built.log.push("pool:acquire");
  });
  return pool;
}

/** A pool of one slot whose first life removed `Vel`, released. `log` is emptied. */
async function removedSlot(handle: RealEngineHandle, name: string) {
  const built = definition(name);
  const pool = await install(handle, built);
  const id = handle.engine.run(() => pool.acquire(LIFE_1));
  handle.engine.removeComponent(id, Vel);
  pool.release(id);
  await handle.advance(1, STEP);
  built.log.length = 0;
  const acquire = (props: Start): EntityId => handle.engine.run(() => pool.acquire(props));
  return { ...built, pool, id, acquire };
}

/** Boots one real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** The rows of `id`, copied. */
function rows(handle: RealEngineHandle, id: EntityId) {
  return {
    tag: { ...handle.engine.getComponent(id, Tag) },
    vel: handle.engine.hasComponent(id, Vel)
      ? { ...handle.engine.getComponent(id, Vel) }
      : "absent",
  };
}

describe("a pool reuse whose init writes a removed component", () => {
  it("a reuse whose init writes a removed component throws the code and message", () =>
    withEngine(async (handle) => {
      const { acquire } = await removedSlot(handle, "pool-removed-message");
      const error = thrownBy(() => acquire(REFUSED));
      const report =
        error instanceof GwenError
          ? {
              code: error.code,
              line: error.message.split("\n")[0],
              composable: error.composable,
              hint: error.hint,
            }
          : error;
      expect(report).toEqual({
        code: CODE,
        line: '[pool.acquire()] init of "pool-removed-message" wrote "PoolRemovedVel", which this pooled slot no longer has (a previous life removed it).',
        composable: "pool.acquire",
        hint: __GWEN_DEV__
          ? "Do not remove prefab components from a pooled actor, or write this component in onReset after adding it back."
          : undefined,
      });
    }));

  it("the refused reuse writes no row and no pose", () =>
    withEngine(async (handle) => {
      const { acquire, id, poses } = await removedSlot(handle, "pool-removed-rows");
      thrownBy(() => acquire(REFUSED));
      await handle.advance(1, STEP);
      expect({
        ...rows(handle, id),
        pose: poses.get(id)?.(),
        dormant: isEntityDormant(handle.engine, id),
      }).toEqual({ tag: { v: 1 }, vel: "absent", pose: "10,10", dormant: true });
    }));

  it("the refused reuse runs no callback and counts nothing", () =>
    withEngine(async (handle) => {
      const { acquire, log, pool } = await removedSlot(handle, "pool-removed-callbacks");
      const before = { ...pool.stats() };
      thrownBy(() => acquire(REFUSED));
      expect({ log, stats: { ...pool.stats() } }).toEqual({ log: [], stats: before });
    }));

  it("the refused slot throws again, then serves an init that skips the component", () =>
    withEngine(async (handle) => {
      const { acquire, id } = await removedSlot(handle, "pool-removed-again");
      const refused = [codeOf(() => acquire(REFUSED)), codeOf(() => acquire(REFUSED))];
      let again: EntityId | undefined;
      thrownBy(() => {
        again = acquire({ tag: 7, at: 70 });
      });
      expect({ refused, again, ...rows(handle, id) }).toEqual({
        refused: [CODE, CODE],
        again: id,
        tag: { v: 7 },
        vel: "absent",
      });
    }));

  it("the refused reuse releases its init run", () =>
    withEngine(async (handle) => {
      const { Unit, acquire, sets } = await removedSlot(handle, "pool-removed-run");
      const refused = codeOf(() => acquire(REFUSED));
      const seen = [...sets];
      const plain = handle.engine.run(() => useActor(Unit).spawn({ tag: 9, vel: 9, at: 90 }));
      expect({ refused, known: seen.includes(sets.at(-1)), ...rows(handle, plain) }).toEqual({
        refused: CODE,
        // Dev builds a new run for each init: only production proves the release, by reuse.
        known: !__GWEN_DEV__,
        tag: { v: 9 },
        vel: { x: 9 },
      });
    }));

  it("a refused reuse on one engine leaves the pool of the other working", () =>
    withEngine((one) =>
      withEngine(async (two) => {
        const built = definition("pool-removed-two-engines");
        const poolOne = await install(one, built);
        const poolTwo = await install(two, built);
        const idOne = one.engine.run(() => poolOne.acquire(LIFE_1));
        const idTwo = two.engine.run(() => poolTwo.acquire(LIFE_1));
        one.engine.removeComponent(idOne, Vel);
        poolOne.release(idOne);
        poolTwo.release(idTwo);
        await one.advance(1, STEP);
        await two.advance(1, STEP);

        const refused = codeOf(() => one.engine.run(() => poolOne.acquire(REFUSED)));
        const again = two.engine.run(() => poolTwo.acquire({ tag: 8, vel: 8, at: 80 }));
        expect({ refused, reused: again === idTwo, ...rows(two, again) }).toEqual({
          refused: CODE,
          reused: true,
          tag: { v: 8 },
          vel: { x: 8 },
        });
      }),
    ));
});
