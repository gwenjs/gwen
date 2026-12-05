/** On real wasm, a pool release whose child throws, or a superseded release that throws, still finishes. */
import { describe, expect, it } from "vitest";
import type { GwenErrorPayload, GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/engine-types";
import { onCleanup } from "../../src/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onRelease,
  useActorPool,
  useChildren,
  useEntityId,
} from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import { createRealEngine } from "./harness.js";

const Body = defineComponent({
  name: "PoolReleaseCascadeFailureBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

const boom = new Error("boom");
const boom2 = new Error("boom 2");

/** What the callbacks do, read on each call. */
interface Mode {
  /** Step label (`onRelease`, `child onRelease`, `child cleanup`) to the error that step throws after it logs. */
  fail: Map<string, Error>;
  /** Only this child throws, when set. The parent's `onRelease` ignores it. */
  failFor: EntityId | null;
}

function modeOf(fail: Record<string, Error> = {}): Mode {
  return { fail: new Map(Object.entries(fail)), failFor: null };
}

/** Log `label`, then throw what `mode.fail` maps it to. */
function step(log: string[], mode: Mode, self: EntityId, label: string): void {
  log.push(label);
  const error = mode.fail.get(label);
  if (error && (label === "onRelease" || mode.failFor === null || mode.failFor === self)) {
    throw error;
  }
}

/**
 * Install a parent pool of `parentSize`, a child pool of 2 and a plain child actor, then acquire one
 * parent. Callbacks and the parent's `pool:release` log into `log`.
 */
async function familyOf(engine: GwenEngine, mode: Mode, parentSize = 1) {
  const log: string[] = [];
  const owners = new Map<EntityId, ChildrenHandle>();
  const Child = defineActor(prefab, () => {
    const self = useEntityId();
    onRelease(() => step(log, mode, self, "child onRelease"));
    return {};
  });
  const Plain = defineActor(prefab, () => {
    const self = useEntityId();
    onCleanup(() => step(log, mode, self, "child cleanup"));
    return {};
  });
  const Parent = defineActor(prefab, () => {
    const self = useEntityId();
    owners.set(self, useChildren());
    onRelease(() => step(log, mode, self, "onRelease"));
    return {};
  });
  await engine.use(Child._plugin);
  await engine.use(Plain._plugin);
  await engine.use(Parent._plugin);
  const ChildPool = defineActorPool(Child, { size: 2 });
  const ParentPool = defineActorPool(Parent, { size: parentSize });
  await engine.use(ChildPool.plugin);
  await engine.use(ParentPool.plugin);
  const childPool = engine.run(() => useActorPool(ChildPool));
  const parentPool = engine.run(() => useActorPool(ParentPool));
  parentPool.hooks.hook("pool:release", () => {
    log.push("pool:release");
  });
  const parent = engine.run(() => parentPool.acquire());

  /** Give `owner` two children: acquired from the child pool and adopted, or spawned by `add`. */
  function childrenOf(owner: EntityId, kind: "pooled" | "plain"): EntityId[] {
    const handle = owners.get(owner);
    if (!handle) throw new Error("the parent has no children handle");
    const ids: EntityId[] = [];
    for (let i = 0; i < 2; i += 1) {
      if (kind === "plain") {
        ids.push(engine.run(() => handle.add(Plain).entityId));
        continue;
      }
      const entityId = engine.run(() => childPool.acquire());
      handle.adopt({ entityId, api: undefined, moveTo: () => {}, despawn: () => {} });
      ids.push(entityId);
    }
    return ids;
  }

  return { log, parent, parentPool, childPool, childrenOf };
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

describe("a pool release whose child or superseded release throws", () => {
  it.each([
    { which: "first", at: 0 },
    { which: "last", at: 1 },
  ])(
    "a release whose pooled $which child throws still releases the other child and parks the parent slot",
    ({ at }) =>
      withEngine(async (engine, { events }) => {
        const mode = modeOf({ "child onRelease": boom });
        const { parent, parentPool, childPool, childrenOf } = await familyOf(engine, mode);
        mode.failFor = childrenOf(parent, "pooled")[at] ?? null;
        await releaseAll(engine, parentPool.release, [parent]);
        expect([
          childPool.stats().active,
          childPool.stats().available,
          parentPool.stats().active,
          parentPool.stats().available,
          events.map((event) => [event.error, event.target, event.source, event.context?.hook]),
        ]).toEqual([
          0,
          2,
          0,
          1,
          [[boom, undefined, `pool:${parentPool.actorName}`, "engine:afterTick"]],
        ]);
      }),
  );

  it("a release whose plain child throws on cleanup still despawns the other children and parks the parent slot", () =>
    withEngine(async (engine) => {
      const mode = modeOf({ "child cleanup": boom });
      const { parent, parentPool, childrenOf } = await familyOf(engine, mode);
      const children = childrenOf(parent, "plain");
      mode.failFor = children[0] ?? null;
      await releaseAll(engine, parentPool.release, [parent]);
      expect([
        children.map((id) => engine.isAlive(id)),
        parentPool.stats().active,
        parentPool.stats().available,
      ]).toEqual([[false, false], 0, 1]);
    }));

  it("a child that throws after a callback that threw is logged and the callback error is the one emitted", () =>
    withEngine(async (engine, { entries, events }) => {
      const mode = modeOf({ onRelease: boom, "child onRelease": boom2 });
      const { parent, parentPool, childrenOf } = await familyOf(engine, mode);
      mode.failFor = childrenOf(parent, "pooled")[0] ?? null;
      await releaseAll(engine, parentPool.release, [parent]);
      const logged = entries.filter(
        (entry) =>
          entry.tag === `pool:${parentPool.actorName}` &&
          entry.message === "pool release callback threw",
      );
      expect([events.map((event) => event.error), logged.length]).toEqual([[boom], 1]);
    }));

  it("a superseded release that throws leaves the new actor acquired and counted and emits the failure on the error bus", () =>
    withEngine(async (engine, { events }) => {
      const mode = modeOf({ onRelease: boom });
      const { log, parent, parentPool } = await familyOf(engine, mode, 2);
      engine.destroyEntity(parent);
      const next = attempt(() => engine.run(() => parentPool.acquire()));
      await new Promise((resolve) => setTimeout(resolve, 0));
      const { active, acquireCount } = parentPool.stats();
      const seen = events.map((event) => [
        event.error,
        event.target,
        event.source,
        event.context?.hook,
      ]);
      expect([
        typeof next === "bigint" && next !== parent,
        active,
        acquireCount,
        seen,
        log.filter((entry) => entry === "pool:release"),
      ]).toEqual([
        true,
        1,
        2,
        [[boom, undefined, `pool:${parentPool.actorName}`, "pool:acquire"]],
        ["pool:release"],
      ]);
    }));

  it("a superseded release whose child throws still despawns the other children and fires pool:release", () =>
    withEngine(async (engine, { events }) => {
      const mode = modeOf({ "child cleanup": boom });
      const { log, parent, parentPool, childrenOf } = await familyOf(engine, mode, 2);
      const children = childrenOf(parent, "plain");
      mode.failFor = children[0] ?? null;
      engine.destroyEntity(parent);
      attempt(() => engine.run(() => parentPool.acquire()));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect([
        engine.isAlive(children[1] ?? parent),
        log.filter((entry) => entry === "pool:release"),
        events.length,
      ]).toEqual([false, ["pool:release"], 1]);
    }));
});
