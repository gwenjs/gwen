/** On real wasm, a pool reuse whose `onReset` or `onEnable` throws puts the slot back and undoes it. */
import { describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { GwenEngine } from "../../src/engine/engine-types";
import { isEntityDormant } from "../../src/engine/entity-dormancy";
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
} from "../../src/actor/index";
import type { PrefabDefinition } from "../../src/actor/index";
import type { ComponentDef } from "../../src/system/runtime/define-system";
import { onUpdate, useQuery } from "../../src/system/index";
import { createRealEngine } from "./harness.js";

const Marker = defineComponent({
  name: "PoolReuseFailureMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Body = defineComponent({
  name: "PoolReuseFailureBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

const boom = new Error("boom");
const undoBoom = new Error("undo boom");

/** What the callbacks do. The factory reads `releases` once; the rest is read on each call. */
interface Mode {
  /** The callback that logs, then throws `boom`. */
  fail: "onReset" | "onEnable" | null;
  /** The first callback of this kind logs, then throws `undoBoom`. */
  undoFail: "onDisable" | "onRelease" | null;
  /** Number of `onDisable` callbacks the factory registers. */
  disables: number;
  /** Number of `onRelease` callbacks the factory registers. */
  releases: number;
  /** Number of `onUpdate` calls. */
  updates: number;
}

function modeOf(releases = 1, disables = 1): Mode {
  return { fail: null, undoFail: null, disables, releases, updates: 0 };
}

/** Log `name`, plus ` <n>` past the first callback, and throw `undoBoom` from the first one of `mode.undoFail`. */
function undoStep(log: string[], mode: Mode, name: "onDisable" | "onRelease", i: number): void {
  log.push(`${name}${i === 0 ? "" : ` ${i + 1}`}`);
  if (i === 0 && mode.undoFail === name) throw undoBoom;
}

/**
 * Install an actor and a pool of `size` on `engine`, then warm one slot so the next
 * acquire is a reuse. The callbacks and the pool hooks log into `log`, emptied after the warm-up.
 */
async function warmPoolOf(
  engine: GwenEngine,
  log: string[],
  mode: Mode,
  size: number,
  from: PrefabDefinition<readonly ComponentDef[]> = prefab,
) {
  const Actor = defineActor(from, () => {
    onReset(() => {
      log.push("onReset");
      if (mode.fail === "onReset") throw boom;
    });
    onEnable(() => {
      log.push("onEnable");
      if (mode.fail === "onEnable") throw boom;
    });
    for (let i = 0; i < mode.disables; i += 1) onDisable(() => undoStep(log, mode, "onDisable", i));
    for (let i = 0; i < mode.releases; i += 1) onRelease(() => undoStep(log, mode, "onRelease", i));
    onUpdate(() => {
      mode.updates += 1;
    });
    return {};
  });
  await engine.use(Actor._plugin);
  const Pool = defineActorPool(Actor, { size });
  await engine.use(Pool.plugin);
  const pool = engine.run(() => useActorPool(Pool));
  pool.hooks.hook("pool:acquire", () => {
    log.push("pool:acquire");
  });
  pool.hooks.hook("pool:release", () => {
    log.push("pool:release");
  });
  const first = engine.run(() => pool.acquire());
  pool.release(first);
  await engine.advance(1 / 60);
  log.length = 0;
  mode.updates = 0;
  return { Actor, pool, first };
}

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** Open one chunk loop on `engine`, run `body` in it, and return what the loop end threw. */
function inOpenLoop(engine: GwenEngine, body: () => void): unknown {
  engine.addComponent(engine.createEntity(), Marker, { x: 0 });
  const query = engine.run(() => useQuery([Marker]));
  return thrownBy(() => {
    for (const _chunk of query) {
      body();
      break;
    }
  });
}

/** Build a real engine whose logger delivers into `entries`, run `body`, then dispose it. */
async function withEngine(
  body: (engine: GwenEngine, entries: GwenLogEntry[]) => Promise<void>,
): Promise<void> {
  const entries: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
  });
  try {
    await body(handle.engine, entries);
  } finally {
    await handle.dispose();
  }
}

function entities(engine: GwenEngine): number {
  return engine.getStats().entityCount;
}

/**
 * Fail a reuse in `onReset` while the first `callback` of the undo throws `undoBoom`. Asserts the
 * caller gets `boom`, and returns `[log, rollback error entries on pool:<actorName>, available]`.
 */
async function undoThrows(
  engine: GwenEngine,
  entries: GwenLogEntry[],
  callback: "onDisable" | "onRelease",
  mode: Mode,
): Promise<[string[], number, number]> {
  const log: string[] = [];
  const { pool } = await warmPoolOf(engine, log, mode, 1);
  mode.fail = "onReset";
  mode.undoFail = callback;
  expect(thrownBy(() => engine.run(() => pool.acquire()))).toBe(boom);
  const logged = entries.filter(
    (entry) =>
      entry.tag === `pool:${pool.actorName}` &&
      entry.level === "error" &&
      entry.message === "pool reuse rollback threw",
  );
  return [log, logged.length, pool.stats().available];
}

describe("a pool reuse that throws", () => {
  it.each([{ callback: "onReset" as const }, { callback: "onEnable" as const }])(
    "a reuse whose $callback throws rethrows that error and puts the slot back dormant and available",
    ({ callback }) =>
      withEngine(async (engine) => {
        const log: string[] = [];
        const mode = modeOf();
        const { pool, first } = await warmPoolOf(engine, log, mode, 1);
        mode.fail = callback;
        expect(thrownBy(() => engine.run(() => pool.acquire()))).toBe(boom);
        const { available, active, acquireCount, peakActive } = pool.stats();
        const poolHooks = log.filter((entry) => entry.startsWith("pool:"));
        expect([
          isEntityDormant(engine, first),
          available,
          active,
          acquireCount,
          peakActive,
          poolHooks,
        ]).toEqual([true, 1, 0, 1, 1, []]);
      }),
  );

  it("the acquire after one or two failed reuses serves the same slot and the pool never holds a second actor", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const mode = modeOf();
      const { Actor, pool, first } = await warmPoolOf(engine, log, mode, 1);
      const before = entities(engine);
      mode.fail = "onReset";
      expect(thrownBy(() => engine.run(() => pool.acquire()))).toBe(boom);
      expect(thrownBy(() => engine.run(() => pool.acquire()))).toBe(boom);

      mode.fail = null;
      const id = engine.run(() => pool.acquire());
      const count = engine.run(() => useActor(Actor).count());
      const { active, available, acquireCount } = pool.stats();
      expect([
        id === first,
        count,
        entities(engine) - before,
        active,
        available,
        acquireCount,
      ]).toEqual([true, 1, 0, 1, 0, 2]);
    }));

  it("a failed reuse pauses the scope again: no update runs while the slot is dormant", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const mode = modeOf();
      const { pool } = await warmPoolOf(engine, log, mode, 1);
      mode.fail = "onEnable";
      expect(thrownBy(() => engine.run(() => pool.acquire()))).toBe(boom);
      await engine.advance(1 / 60);
      expect(mode.updates).toBe(0);
    }));

  it("a failed reuse runs onDisable then onRelease and fires neither actor:disable nor pool:release", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const mode = modeOf();
      const { pool } = await warmPoolOf(engine, log, mode, 1);
      let disabled = 0;
      let released = 0;
      const offDisable = engine.hooks.hook("actor:disable", () => {
        disabled += 1;
      });
      const offRelease = pool.hooks.hook("pool:release", () => {
        released += 1;
      });
      try {
        mode.fail = "onReset";
        expect(thrownBy(() => engine.run(() => pool.acquire()))).toBe(boom);
      } finally {
        offDisable();
        offRelease();
      }
      expect([log, disabled, released]).toEqual([["onReset", "onDisable", "onRelease"], 0, 0]);
    }));

  it("an onRelease that throws during the undo is logged, the next onRelease still runs and the original error reaches the caller", () =>
    withEngine(async (engine, entries) => {
      const seen = await undoThrows(engine, entries, "onRelease", modeOf(2, 1));
      expect(seen).toEqual([["onReset", "onDisable", "onRelease", "onRelease 2"], 1, 1]);
    }));

  it("an onDisable that throws during the undo is logged, the next onDisable and onRelease still run and the original error reaches the caller", () =>
    withEngine(async (engine, entries) => {
      const seen = await undoThrows(engine, entries, "onDisable", modeOf(1, 2));
      expect(seen).toEqual([["onReset", "onDisable", "onDisable 2", "onRelease"], 1, 1]);
    }));

  it("a failed reuse of an actor with no component puts the live slot back and the next acquire serves the same id", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const mode = modeOf();
      const { Actor, pool, first } = await warmPoolOf(engine, log, mode, 1, definePrefab([]));
      mode.fail = "onReset";
      expect(thrownBy(() => engine.run(() => pool.acquire()))).toBe(boom);
      const available = pool.stats().available;
      mode.fail = null;
      const id = engine.run(() => pool.acquire());
      const count = engine.run(() => useActor(Actor).count());
      expect([available, id === first, count]).toEqual([1, true, 1]);
    }));

  it("a failed reuse inside an open chunk loop leaves the slot dormant once the loop ends", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const mode = modeOf();
      const { pool, first } = await warmPoolOf(engine, log, mode, 1);
      mode.fail = "onReset";
      const leave = inOpenLoop(engine, () => {
        engine.run(() => pool.acquire());
      });
      expect(leave).toBe(boom);
      expect([isEntityDormant(engine, first), pool.stats().available]).toEqual([true, 1]);
    }));

  it("destroyAll after a failed reuse despawns the slot", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const mode = modeOf();
      const before = entities(engine);
      const { Actor, pool } = await warmPoolOf(engine, log, mode, 1);
      mode.fail = "onReset";
      expect(thrownBy(() => engine.run(() => pool.acquire()))).toBe(boom);
      pool.destroyAll();
      const count = engine.run(() => useActor(Actor).count());
      expect([entities(engine) - before, count]).toEqual([0, 0]);
    }));
});
