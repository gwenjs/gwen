/** On real wasm, `useChildren().add` whose placement throws keeps the placement error, also when a rollback despawn throws. */
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";
import type { GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup } from "../../src/index";
import { defineActor, definePrefab, useChildren, useEntityId } from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import { createRealEngine } from "./harness.js";

const Body = defineComponent({
  name: "ChildrenAddRollbackBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

const cleanupError = new Error("cleanup boom");

interface Sinks {
  entries: GwenLogEntry[];
  /** When set, the `onCleanup` of every `Child` throws `cleanupError`. */
  failCleanup: { on: boolean };
}

/**
 * Build a real engine whose logger delivers into the sinks, run `body`, then clear the cleanup
 * failure (so teardown cannot throw) and dispose it.
 */
async function withEngine(
  body: (engine: GwenEngine, sinks: Sinks) => Promise<void>,
): Promise<void> {
  const sinks: Sinks = { entries: [], failCleanup: { on: false } };
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => sinks.entries.push(entry) }] },
  });
  try {
    await body(handle.engine, sinks);
  } finally {
    sinks.failCleanup.on = false;
    await handle.dispose();
  }
}

/** Install `Child` (its cleanup may throw) and `Parent` (keeps its `useChildren()` handle), spawn a parent. */
async function setup(engine: GwenEngine, failCleanup: Sinks["failCleanup"]) {
  const owners = new Map<EntityId, ChildrenHandle>();
  const Child = defineActor(prefab, () => {
    onCleanup(() => {
      if (failCleanup.on) throw cleanupError;
    });
    return {};
  });
  const Parent = defineActor(prefab, () => {
    owners.set(useEntityId(), useChildren());
    return {};
  });
  await engine.use(Child._plugin);
  await engine.use(Parent._plugin);

  const parent = engine.run(() => Parent._plugin.spawn());
  const children = owners.get(parent);
  if (!children) throw new Error("the parent has no children handle");

  /** A handle to a despawned entity: the next spawn reuses its index, so using it as parent is a self-parent. */
  const stale = engine.run(() => {
    const id = Child._plugin.spawn();
    Child._plugin.despawn(id);
    return { entityId: id, api: undefined, moveTo: () => {}, despawn: () => {} };
  });

  /** `children.add(def)` placed under the stale parent: the placement throws. */
  const addUnderStaleParent = (def: typeof Child = Child): unknown => {
    try {
      engine.run(() => children.add(def, { at: [1, 1], parent: stale }));
    } catch (error) {
      return error;
    }
    throw new Error("the placement did not throw");
  };
  return { Child, children, stale, addUnderStaleParent };
}

/** `[code, message up to "Invalid parent:"]` of a typed error, so a wrong error shows both. */
function describeError(error: unknown): unknown {
  if (!(error instanceof GwenError)) return String(error);
  const marker = "Invalid parent:";
  const line = error.message.split("\n")[0] ?? "";
  const end = line.indexOf(marker);
  const prefix = end === -1 ? line : line.slice(0, end + marker.length);
  return [error.code, prefix];
}

const placementError = ["CORE:INVALID_PARENT", "[GWEN] Invalid parent:"];

describe("useChildren().add whose placement and rollback both throw", () => {
  it("add rethrows the placement error and leaves no child when the rollback despawn throws", () =>
    withEngine(async (engine, { failCleanup }) => {
      const { Child, children, addUnderStaleParent } = await setup(engine, failCleanup);
      const before = engine.getStats().entityCount;
      failCleanup.on = true;
      const thrown = addUnderStaleParent();
      expect([
        describeError(thrown),
        engine.getStats().entityCount - before,
        Child._instances.size,
        children.all.size,
      ]).toEqual([placementError, 0, 0, 0]);
    }));

  it("add with a stale parent: no rollback, no log", () =>
    withEngine(async (engine, { entries, failCleanup }) => {
      const { addUnderStaleParent } = await setup(engine, failCleanup);
      failCleanup.on = true;
      const thrown = addUnderStaleParent();
      const logs = entries.filter((entry) => entry.message === "children.add rollback threw");
      expect([describeError(thrown), logs.length]).toEqual([placementError, 0]);
    }));

  it("add logs the rollback error at error level only when the rollback despawn throws", () =>
    withEngine(async (engine, { entries, failCleanup }) => {
      const { Child, addUnderStaleParent } = await setup(engine, failCleanup);
      // A copy of the plugin is placed after its spawn, so the rollback despawn runs.
      const Copy = { ...Child, _plugin: { ...Child._plugin } };
      const rollbackLogs = (): GwenLogEntry[] =>
        entries.filter((entry) => entry.message === "children.add rollback threw");

      const quiet = addUnderStaleParent(Copy);
      const quietLogs = rollbackLogs().length;
      failCleanup.on = true;
      const loud = addUnderStaleParent(Copy);
      const [logged] = rollbackLogs();
      expect([
        describeError(quiet),
        quietLogs,
        describeError(loud),
        rollbackLogs().length,
        logged?.level,
        logged?.tag,
        logged?.payload,
      ]).toEqual([
        placementError,
        0,
        placementError,
        1,
        "error",
        "gwen:children",
        { error: "Error: cleanup boom" },
      ]);
    }));
});
