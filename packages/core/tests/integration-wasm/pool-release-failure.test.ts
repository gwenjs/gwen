/** On real wasm, a deferred pool release whose `onDisable` or `onRelease` throws still finishes. */
import { describe, expect, it } from "vitest";
import type { GwenErrorPayload, GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/engine-types";
import { isEntityDormant } from "../../src/engine/entity-dormancy";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDisable,
  onRelease,
  useActorPool,
  useEntityId,
} from "../../src/actor/index";
import { createRealEngine } from "./harness.js";

const Body = defineComponent({
  name: "PoolReleaseFailureBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

const boom = new Error("boom");
const boom2 = new Error("boom 2");

/** What the callbacks do. The factory reads `disables` and `releases` once; the rest is read on each call. */
interface Mode {
  /** Step label (`onDisable`, `onRelease 2`, …) to the error that step throws after it logs. */
  fail: Map<string, Error>;
  /** Only this actor throws, when set. */
  failFor: EntityId | null;
  disables: number;
  releases: number;
}

function modeOf(fail: Record<string, Error> = {}, disables = 1, releases = 1): Mode {
  return { fail: new Map(Object.entries(fail)), failFor: null, disables, releases };
}

/** Log `name`, plus ` <n>` past the first callback, then throw what `mode.fail` maps that label to. */
function step(log: string[], mode: Mode, self: EntityId, name: string, i: number): void {
  const label = `${name}${i === 0 ? "" : ` ${i + 1}`}`;
  log.push(label);
  const error = mode.fail.get(label);
  if (error && (mode.failFor === null || mode.failFor === self)) throw error;
}

/** Install an actor and a pool of `size` on `engine`, then acquire `size` actors. Callbacks and hooks log into `log`. */
async function fullPoolOf(engine: GwenEngine, log: string[], mode: Mode, size: number) {
  const Actor = defineActor(prefab, () => {
    const self = useEntityId();
    for (let i = 0; i < mode.disables; i += 1)
      onDisable(() => step(log, mode, self, "onDisable", i));
    for (let i = 0; i < mode.releases; i += 1)
      onRelease(() => step(log, mode, self, "onRelease", i));
    return {};
  });
  await engine.use(Actor._plugin);
  const Pool = defineActorPool(Actor, { size });
  await engine.use(Pool.plugin);
  const pool = engine.run(() => useActorPool(Pool));
  engine.hooks.hook("actor:disable", () => {
    log.push("actor:disable");
  });
  pool.hooks.hook("pool:release", () => {
    log.push("pool:release");
  });
  const ids: EntityId[] = [];
  for (let i = 0; i < size; i += 1) ids.push(engine.run(() => pool.acquire()));
  return { pool, ids };
}

/** Release `ids` in order, then run one frame so the deferred flush runs, and let the hook promises settle. */
async function releaseAll(engine: GwenEngine, release: (id: EntityId) => void, ids: EntityId[]) {
  for (const id of ids) release(id);
  await engine.advance(1 / 60);
  await new Promise((resolve) => setTimeout(resolve, 0));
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
}

/** Build a real engine whose logger and error bus deliver into the sinks, run `body`, then dispose it. */
async function withEngine(
  body: (engine: GwenEngine, sinks: Sinks) => Promise<void>,
): Promise<void> {
  const sinks: Sinks = { entries: [], events: [] };
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => sinks.entries.push(entry) }] },
  });
  const off = handle.engine.errors.on((event) => sinks.events.push(event));
  try {
    await body(handle.engine, sinks);
  } finally {
    off();
    await handle.dispose();
  }
}

describe("a pool release that throws", () => {
  it.each([
    { which: "first", at: 0 },
    { which: "middle", at: 1 },
    { which: "last", at: 2 },
  ])("a release batch whose $which id throws still releases the other ids", ({ at }) =>
    withEngine(async (engine) => {
      const mode = modeOf({ onRelease: boom });
      const { pool, ids } = await fullPoolOf(engine, [], mode, 3);
      mode.failFor = ids[at] ?? null;
      await releaseAll(engine, pool.release, ids);
      const { active, available } = pool.stats();
      const dormant = ids.map((id) => isEntityDormant(engine, id));
      expect([active, available, dormant]).toEqual([0, 3, [true, true, true]]);
    }),
  );

  it("a release whose onDisable throws runs the later onDisable, emits actor:disable, runs onRelease, fires pool:release and parks the slot", () =>
    withEngine(async (engine, { entries, events }) => {
      const log: string[] = [];
      const mode = modeOf({ onDisable: boom, "onDisable 2": boom2 }, 2);
      const { pool, ids } = await fullPoolOf(engine, log, mode, 1);
      await releaseAll(engine, pool.release, ids);
      const dormant = ids.map((id) => isEntityDormant(engine, id));
      const logged = entries.filter((entry) => entry.message === "pool release callback threw");
      expect([
        log,
        dormant,
        pool.stats().available,
        events.map((e) => e.error),
        logged.length,
      ]).toEqual([
        ["onDisable", "onDisable 2", "actor:disable", "onRelease", "pool:release"],
        [true],
        1,
        [boom],
        1,
      ]);
    }));

  it("a release whose onRelease throws runs the later onRelease and parks the slot dormant and available", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const { pool, ids } = await fullPoolOf(engine, log, modeOf({ onRelease: boom }, 1, 2), 1);
      await releaseAll(engine, pool.release, ids);
      const dormant = ids.map((id) => isEntityDormant(engine, id));
      const { available, active } = pool.stats();
      expect([log, dormant, available, active]).toEqual([
        ["onDisable", "actor:disable", "onRelease", "onRelease 2", "pool:release"],
        [true],
        1,
        0,
      ]);
    }));

  it("a failed release is emitted once on the error bus with no target, and the pool keeps flushing on the next frame", () =>
    withEngine(async (engine, { events }) => {
      const mode = modeOf({ onRelease: boom });
      const { pool, ids } = await fullPoolOf(engine, [], mode, 2);
      mode.failFor = ids[0] ?? null;
      await releaseAll(engine, pool.release, ids.slice(0, 1));
      await releaseAll(engine, pool.release, ids.slice(1));
      const seen = events.map((event) => [
        event.code,
        event.source,
        event.error,
        event.target,
        event.context?.hook,
      ]);
      expect([seen, engine.isolated().length, pool.stats().available]).toEqual([
        [
          [
            "CORE:PLUGIN_RUNTIME_ERROR",
            `pool:${pool.actorName}`,
            boom,
            undefined,
            "engine:afterTick",
          ],
        ],
        0,
        2,
      ]);
    }));

  it("a second callback that throws in the same release is logged and the first error is the one emitted", () =>
    withEngine(async (engine, { entries, events }) => {
      const mode = modeOf({ onRelease: boom, "onRelease 2": boom2 }, 1, 2);
      const { pool, ids } = await fullPoolOf(engine, [], mode, 1);
      await releaseAll(engine, pool.release, ids);
      const logged = entries.filter(
        (entry) =>
          entry.tag === `pool:${pool.actorName}` &&
          entry.level === "error" &&
          entry.message === "pool release callback threw",
      );
      expect([logged.length, events.map((event) => event.error)]).toEqual([1, [boom]]);
    }));

  it("a full pool whose every release throws emits one event per slot and parks them all", () =>
    withEngine(async (engine, { events }) => {
      const { pool, ids } = await fullPoolOf(engine, [], modeOf({ onRelease: boom }), 3);
      await releaseAll(engine, pool.release, ids);
      const { available, active } = pool.stats();
      expect([events.length, available, active]).toEqual([3, 3, 0]);
    }));

  it("the acquire after a failed release serves the same slot", () =>
    withEngine(async (engine) => {
      const mode = modeOf({ onRelease: boom });
      const { pool, ids } = await fullPoolOf(engine, [], mode, 1);
      await releaseAll(engine, pool.release, ids);
      const released = pool.stats().active;
      mode.fail.clear();
      const id = attempt(() => engine.run(() => pool.acquire()));
      const { active, acquireCount } = pool.stats();
      expect([released, id === ids[0], active, acquireCount]).toEqual([0, true, 1, 2]);
    }));
});
