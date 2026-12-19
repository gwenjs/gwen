/** On real wasm, an actor despawn whose child throws still despawns the other children and the parent. */
import { describe, expect, it } from "vitest";
import type { GwenErrorPayload, GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup } from "../../src/index";
import { useHook } from "../../src/hooks/use-hook";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onRelease,
  useActor,
  useActorPool,
  useChildren,
  useEntityId,
} from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import { startScenes } from "../../src/bootstrap";
import { defineScene, useScenes } from "../../src/scene-entry";
import { createRealEngine } from "./harness.js";

const Body = defineComponent({
  name: "ActorTeardownFailureBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

const boom = new Error("boom");
const boom2 = new Error("boom 2");

/** Child number (`0` is the parent) to the error its `onCleanup` throws, read on each call. */
interface Mode {
  fail: Map<number, Error>;
}

/** Throw what `mode.fail` maps `n` to, if anything. */
function failIn(mode: Mode, n: number): void {
  const error = mode.fail.get(n);
  if (error) throw error;
}

/**
 * Install `Plain` (`{ n }`: cleanup logs `child n`, release logs `release n`, either may throw)
 * and `Parent` (keeps `useChildren()`, counts `onDestroy` and ticks, its cleanup may throw).
 */
async function familyOf(engine: GwenEngine, mode: Mode) {
  const log: string[] = [];
  const owners = new Map<EntityId, ChildrenHandle>();
  const counts = { destroyed: 0, ticks: 0 };
  const Plain = defineActor(prefab, (props: { n: number }) => {
    onCleanup(() => {
      log.push(`child ${props.n}`);
      failIn(mode, props.n);
    });
    onRelease(() => {
      log.push(`release ${props.n}`);
      failIn(mode, props.n);
    });
    return {};
  });
  const Parent = defineActor(prefab, () => {
    owners.set(useEntityId(), useChildren());
    onDestroy(() => {
      counts.destroyed += 1;
    });
    useHook("engine:before-update", () => {
      counts.ticks += 1;
    });
    onCleanup(() => failIn(mode, 0));
    return {};
  });
  await engine.use(Plain._plugin);
  await engine.use(Parent._plugin);

  function handleOf(owner: EntityId): ChildrenHandle {
    const handle = owners.get(owner);
    if (!handle) throw new Error("the parent has no children handle");
    return handle;
  }
  /** Give `owner` a `Plain` child numbered `n`. */
  function add(owner: EntityId, n: number): EntityId {
    return engine.run(() => handleOf(owner).add(Plain, { props: { n } }).entityId);
  }
  /** Give `owner` a `Parent` child. */
  function addParent(owner: EntityId): EntityId {
    return engine.run(() => handleOf(owner).add(Parent).entityId);
  }

  const parent = engine.run(() => Parent._plugin.spawn());
  return { log, counts, Plain, Parent, parent, handleOf, add, addParent };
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
  const sinks: Sinks = { entries: [], events: [], mode: { fail: new Map() } };
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => sinks.entries.push(entry) }] },
  });
  const off = handle.engine.errors.on((event) => sinks.events.push(event));
  try {
    await body(handle.engine, sinks);
  } finally {
    sinks.mode.fail.clear();
    off();
    await handle.dispose();
  }
}

/** Each event as `[error, target, hook, source]`. */
function seen(events: GwenErrorPayload[]): unknown[] {
  return events.map((event) => [event.error, event.target, event.context?.hook, event.source]);
}

/** The `error` field of each error entry logged with `message`. */
function loggedErrors(entries: GwenLogEntry[], message: string): unknown[] {
  return entries
    .filter((entry) => entry.level === "error" && entry.message === message)
    .map((entry) => entry.payload?.error);
}

describe("an actor despawn whose child throws", () => {
  it("despawn despawns every other child when a child cleanup throws, then rethrows that error", () =>
    withEngine(async (engine, { mode }) => {
      const { log, Parent, parent, add } = await familyOf(engine, mode);
      const ids = [add(parent, 1), add(parent, 2), add(parent, 3), parent];
      mode.fail.set(2, boom);
      const thrown = attempt(() => engine.run(() => Parent._plugin.despawn(parent)));
      expect([thrown, log, ids.map((id) => engine.isAlive(id))]).toEqual([
        boom,
        ["child 1", "child 2", "child 3"],
        [false, false, false, false],
      ]);
    }));

  it("despawn still runs onDestroy, disposes the scope and destroys the parent when a child cleanup throws", () =>
    withEngine(async (engine, { mode }) => {
      const { counts, Parent, parent, add } = await familyOf(engine, mode);
      add(parent, 1);
      mode.fail.set(1, boom);
      attempt(() => engine.run(() => Parent._plugin.despawn(parent)));
      counts.ticks = 0;
      await engine.advance(1 / 60);
      expect([
        counts.destroyed,
        counts.ticks,
        Parent._instances.has(parent),
        engine.isAlive(parent),
      ]).toEqual([1, 0, false, false]);
    }));

  it("despawn releases the other pooled children when one pooled child release throws", () =>
    withEngine(async (engine, { mode }) => {
      const { log, Plain, Parent, parent, handleOf } = await familyOf(engine, mode);
      const PlainPool = defineActorPool(Plain, { size: 2 });
      await engine.use(PlainPool.plugin);
      const pool = engine.run(() => useActorPool(PlainPool));
      const children = [1, 2].map((n) => {
        const entityId = engine.run(() => pool.acquire({ n }));
        handleOf(parent).adopt({ entityId, api: undefined, moveTo: () => {}, despawn: () => {} });
        return entityId;
      });
      mode.fail.set(1, boom);
      const thrown = attempt(() => engine.run(() => Parent._plugin.despawn(parent)));
      expect([thrown, children.map((id) => engine.isAlive(id)), pool.stats().active, log]).toEqual([
        boom,
        [true, true],
        0,
        ["release 1", "release 2"],
      ]);
    }));

  it("a second child that throws is logged and the first error is rethrown", () =>
    withEngine(async (engine, { entries, mode }) => {
      const { Parent, parent, add } = await familyOf(engine, mode);
      add(parent, 1);
      add(parent, 2);
      mode.fail.set(1, boom);
      mode.fail.set(2, boom2);
      const thrown = attempt(() => engine.run(() => Parent._plugin.despawn(parent)));
      const logged = loggedErrors(entries, "child despawn threw during despawn");
      expect([thrown, logged.length, logged[0]]).toEqual([boom, 1, "Error: boom 2"]);
    }));

  it("the parent own cleanup error is logged and the child error is rethrown first", () =>
    withEngine(async (engine, { entries, mode }) => {
      const { Parent, parent, add } = await familyOf(engine, mode);
      add(parent, 1);
      mode.fail.set(1, boom);
      mode.fail.set(0, boom2);
      const thrown = attempt(() => engine.run(() => Parent._plugin.despawn(parent)));
      const logged = loggedErrors(entries, "cleanup threw during despawn");
      expect([thrown, logged[0]]).toEqual([boom, "Error: boom 2"]);
    }));

  it("a grandchild cleanup that throws does not leave the other children or the parent alive", () =>
    withEngine(async (engine, { mode }) => {
      const { Parent, parent, add, addParent } = await familyOf(engine, mode);
      const child = addParent(parent);
      const grand = add(child, 1);
      const sibling = add(parent, 2);
      mode.fail.set(1, boom);
      const thrown = attempt(() => engine.run(() => Parent._plugin.despawn(parent)));
      const ids = [grand, child, sibling, parent];
      expect([thrown, ids.map((id) => engine.isAlive(id))]).toEqual([
        boom,
        [false, false, false, false],
      ]);
    }));

  it("a spawn whose factory throws after adding a child whose cleanup throws leaves no entity and rethrows the original error", () =>
    withEngine(async (engine, { entries, mode }) => {
      const { Plain } = await familyOf(engine, mode);
      const fail = (): void => {
        throw boom2;
      };
      const Broken = defineActor(prefab, () => {
        const children = useChildren();
        children.add(Plain, { props: { n: 1 } });
        children.add(Plain, { props: { n: 2 } });
        fail();
        return {};
      });
      await engine.use(Broken._plugin);
      mode.fail.set(1, boom);
      const before = engine.getStats().entityCount;
      const thrown = attempt(() => engine.run(() => Broken._plugin.spawn()));
      expect([
        thrown,
        engine.getStats().entityCount - before,
        loggedErrors(entries, "spawn rollback threw").length,
      ]).toEqual([boom2, 0, 1]);
    }));

  it("despawnAll despawns every instance when one cleanup throws, logs a later error and rethrows the first", () =>
    withEngine(async (engine, { entries, mode }) => {
      const { Plain } = await familyOf(engine, mode);
      const things = engine.run(() => useActor(Plain));
      const ids = [1, 2, 3].map((n) => things.spawn({ n }));
      mode.fail.set(1, boom);
      mode.fail.set(2, boom2);
      const thrown = attempt(() => things.despawnAll());
      expect([
        thrown,
        ids.map((id) => engine.isAlive(id)),
        loggedErrors(entries, "despawn threw during despawnAll")[0],
        things.count(),
      ]).toEqual([boom, [false, false, false], "Error: boom 2", 0]);
    }));

  it("an actor handle whose despawnAll throws on scene leave reports it on the error bus with no target and does not isolate the scene", () =>
    withEngine(async (engine, { events, mode }) => {
      const { Plain } = await familyOf(engine, mode);
      // The scene factory runs, not the initial onEnter: spawn through the kept handle.
      const handles: Array<{ spawn(props: { n: number }): EntityId }> = [];
      const SceneA = defineScene("actor-teardown-failure-a", () => {
        handles.push(useActor(Plain));
      });
      const SceneB = defineScene("actor-teardown-failure-b", () => {});
      await startScenes(
        engine,
        (registry) => {
          registry.register(SceneA);
          registry.register(SceneB);
        },
        SceneA.sceneName,
      );
      mode.fail.set(1, boom);
      const ids: EntityId[] = [];
      await engine.run(async () => {
        const nav = useScenes();
        for (const handle of handles) ids.push(handle.spawn({ n: 1 }), handle.spawn({ n: 2 }));
        await nav.replace(SceneB.sceneName);
      });
      expect([seen(events), engine.isolated().length, ids.map((id) => engine.isAlive(id))]).toEqual(
        [
          [[boom, undefined, "scene:beforeLeave", `actor:${Plain._plugin.name}`]],
          0,
          [false, false],
        ],
      );
    }));
});
