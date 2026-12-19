/** On real wasm, a pool `destroyAll()` whose release or despawn throws still despawns the other slots. */
import { describe, expect, it } from "vitest";
import type { GwenErrorPayload, GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup } from "../../src/index";
import { getCurrentScope } from "@gwenjs/kit";
import { defineSystem } from "../../src/system/runtime/define-system";
import { useHook } from "../../src/hooks/use-hook";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onRelease,
  useActorPool,
  useEntityId,
} from "../../src/actor/index";
import type { PoolOptions } from "../../src/actor/index";
import { startScenes } from "../../src/bootstrap";
import { defineScene, useScenes } from "../../src/scene-entry";
import { createRealEngine } from "./harness.js";

const Body = defineComponent({
  name: "PoolDestroyFailureBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

const boom = new Error("boom");
const boom2 = new Error("boom 2");

/** Id to the error its `onRelease` or its `onCleanup` (run on despawn) throws, read on each call. */
interface Mode {
  release: Map<EntityId, Error>;
  cleanup: Map<EntityId, Error>;
}

/** Throw what `failures` maps `self` to, if anything. */
function failIn(failures: Map<EntityId, Error>, self: EntityId): void {
  const error = failures.get(self);
  if (error) throw error;
}

/** Install a pool of `size`, then acquire `acquired` ids (all of them by default). */
async function poolOf(
  engine: GwenEngine,
  mode: Mode,
  size: number,
  options: Omit<PoolOptions, "size"> = {},
  acquired = size,
) {
  const Thing = defineActor(prefab, () => {
    const self = useEntityId();
    onRelease(() => failIn(mode.release, self));
    onCleanup(() => failIn(mode.cleanup, self));
    return {};
  });
  await engine.use(Thing._plugin);
  const definition = defineActorPool(Thing, { ...options, size });
  await engine.use(definition.plugin);
  const pool = engine.run(() => useActorPool(definition));
  const ids: EntityId[] = [];
  for (let i = 0; i < acquired; i += 1) ids.push(engine.run(() => pool.acquire()));
  return { definition, pool, ids };
}

/** The id at `i`, or a test failure when there is none. */
function at(ids: EntityId[], i: number): EntityId {
  const id = ids[i];
  if (id === undefined) throw new Error(`no id at ${i}`);
  return id;
}

/** The value `fn` returns, or what it throws. */
function attempt(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    return error;
  }
}

interface Sinks {
  entries: GwenLogEntry[];
  events: GwenErrorPayload[];
  mode: Mode;
}

/**
 * Build a real engine whose logger and error bus deliver into the sinks, run `body`, then clear the
 * mode (no callback throws during teardown) and dispose it.
 */
async function withEngine(
  body: (engine: GwenEngine, sinks: Sinks) => Promise<void>,
): Promise<void> {
  const sinks: Sinks = {
    entries: [],
    events: [],
    mode: { release: new Map(), cleanup: new Map() },
  };
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => sinks.entries.push(entry) }] },
  });
  const off = handle.engine.errors.on((event) => sinks.events.push(event));
  try {
    await body(handle.engine, sinks);
  } finally {
    sinks.mode.release.clear();
    sinks.mode.cleanup.clear();
    off();
    await handle.dispose();
  }
}

/** Each event as `[error, target, hook]`. */
function seen(events: GwenErrorPayload[]): unknown[] {
  return events.map((event) => [event.error, event.target, event.context?.hook]);
}

describe("a pool destroyAll whose release or despawn throws", () => {
  it("destroyAll despawns every slot when a pending release throws, then rethrows that error", () =>
    withEngine(async (engine, { mode }) => {
      const { pool, ids } = await poolOf(engine, mode, 3);
      mode.release.set(at(ids, 0), boom);
      for (const id of ids) pool.release(id);
      const thrown = attempt(() => pool.destroyAll());
      expect([
        thrown,
        ids.map((id) => engine.isAlive(id)),
        pool.stats().active,
        pool.stats().available,
      ]).toEqual([boom, [false, false, false], 0, 0]);
    }));

  it("destroyAll despawns the other dormant slots when one despawn throws and rethrows the first error", () =>
    withEngine(async (engine, { mode }) => {
      const { pool, ids } = await poolOf(engine, mode, 3);
      for (const id of ids) pool.release(id);
      await engine.advance(1 / 60);
      mode.cleanup.set(at(ids, 0), boom);
      const thrown = attempt(() => pool.destroyAll());
      expect([thrown, ids.map((id) => engine.isAlive(id)), pool.stats().available]).toEqual([
        boom,
        [false, false, false],
        0,
      ]);
    }));

  it("destroyAll despawns the other active slots when one despawn throws and resets the counters", () =>
    withEngine(async (engine, { mode }) => {
      const { pool, ids } = await poolOf(engine, mode, 3);
      mode.cleanup.set(at(ids, 1), boom);
      const thrown = attempt(() => pool.destroyAll());
      expect([
        thrown,
        ids.map((id) => engine.isAlive(id)),
        pool.stats().active,
        pool.stats().available,
      ]).toEqual([boom, [false, false, false], 0, 0]);
    }));

  it("the acquire after a failed destroyAll builds a fresh actor on an empty pool, and a second destroyAll does not throw", () =>
    withEngine(async (engine, { mode }) => {
      const { pool, ids } = await poolOf(engine, mode, 1);
      mode.cleanup.set(at(ids, 0), boom);
      attempt(() => pool.destroyAll());
      mode.cleanup.clear();
      const id = attempt(() => engine.run(() => pool.acquire()));
      const active = pool.stats().active;
      expect([typeof id, active, attempt(() => pool.destroyAll()) === undefined]).toEqual([
        "bigint",
        1,
        true,
      ]);
    }));

  it("a second despawn that throws in destroyAll is logged and the first error is rethrown", () =>
    withEngine(async (engine, { entries, mode }) => {
      const { pool, ids } = await poolOf(engine, mode, 3);
      mode.cleanup.set(at(ids, 0), boom);
      mode.cleanup.set(at(ids, 2), boom2);
      const thrown = attempt(() => pool.destroyAll());
      const logged = entries.filter(
        (entry) =>
          entry.tag === `pool:${pool.actorName}` && entry.message === "pool destroy callback threw",
      );
      expect([thrown, logged.length]).toEqual([boom, 1]);
    }));

  it("a second pending release that throws in destroyAll is logged and the first error is rethrown", () =>
    withEngine(async (engine, { entries, mode }) => {
      const { pool, ids } = await poolOf(engine, mode, 3);
      mode.release.set(at(ids, 0), boom);
      mode.release.set(at(ids, 1), boom2);
      for (const id of ids) pool.release(id);
      const thrown = attempt(() => pool.destroyAll());
      const logged = entries.filter(
        (entry) =>
          entry.tag === `pool:${pool.actorName}` && entry.message === "pool release callback threw",
      );
      expect([thrown, logged.length]).toEqual([boom, 1]);
    }));

  it("a release error in destroyAll is rethrown before a later despawn error, which is logged", () =>
    withEngine(async (engine, { entries, mode }) => {
      const { pool, ids } = await poolOf(engine, mode, 3);
      mode.release.set(at(ids, 0), boom);
      mode.cleanup.set(at(ids, 1), boom2);
      pool.release(at(ids, 0));
      const thrown = attempt(() => pool.destroyAll());
      const logged = entries.filter(
        (entry) =>
          entry.tag === `pool:${pool.actorName}` && entry.message === "pool destroy callback threw",
      );
      expect([thrown, logged.length]).toEqual([boom, 1]);
    }));

  it("a global pool whose destroyAll throws on engine:stop reports it on the error bus with no target and is not isolated", () =>
    withEngine(async (engine, { events, mode }) => {
      const { ids } = await poolOf(engine, mode, 2, { scope: "global" }, 1);
      // Installed after the pool: its engine:stop handler runs after the pool's, before teardown
      // clears the isolation list.
      const isolatedOnStop: number[] = [];
      await engine.use({
        name: "pool-destroy-failure-probe",
        setup(): void {
          useHook("engine:stop", () => {
            isolatedOnStop.push(engine.isolated().length);
          });
        },
      });
      mode.cleanup.set(at(ids, 0), boom);
      await engine.stop();
      expect([seen(events), isolatedOnStop]).toEqual([[[boom, undefined, "engine:stop"]], [0]]);
    }));

  it("an unscoped pool whose destroyAll throws on scene leave reports it on the error bus with no target and does not isolate the scene", () =>
    withEngine(async (engine, { events, mode }) => {
      const { definition, ids } = await poolOf(engine, mode, 2, {}, 1);
      const SceneA = defineScene("pool-destroy-failure-a", () => {
        useActorPool(definition);
      });
      const SceneB = defineScene("pool-destroy-failure-b", () => {});
      await startScenes(
        engine,
        (registry) => {
          registry.register(SceneA);
          registry.register(SceneB);
        },
        SceneA.sceneName,
      );
      mode.cleanup.set(at(ids, 0), boom);
      await engine.run(async () => {
        await useScenes().replace(SceneB.sceneName);
      });
      expect([seen(events), engine.isolated().length, engine.isAlive(at(ids, 0))]).toEqual([
        [[boom, undefined, "scene:beforeLeave"]],
        0,
        false,
      ]);
      expect(events.map((event) => event.source)).toEqual([expect.stringMatching(/^pool:/)]);
    }));

  it("an unscoped pool whose destroyAll throws on owner dispose reports it on the error bus with no target", () =>
    withEngine(async (engine, { events, mode }) => {
      const { definition, ids } = await poolOf(engine, mode, 2, {}, 1);
      let owner: { dispose(): void } | null = null;
      let ranAfter = false;
      await engine.use(
        defineSystem("pool-destroy-failure-owner", () => {
          // Registered before the pool: the scope runs it after the pool's destroy.
          onCleanup(() => {
            ranAfter = true;
          });
          useActorPool(definition);
          owner = getCurrentScope();
        })(),
      );
      if (owner === null) throw new Error("the system factory did not run");
      mode.cleanup.set(at(ids, 0), boom);
      attempt(() => owner?.dispose());
      expect([ranAfter, engine.isolated().length, seen(events)]).toEqual([
        true,
        0,
        [[boom, undefined, "scope:dispose"]],
      ]);
    }));
});
