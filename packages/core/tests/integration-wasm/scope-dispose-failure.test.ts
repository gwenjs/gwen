/** On real wasm, an actor or a system whose onCleanup throws still runs its other cleanups. */
import { describe, expect, it } from "vitest";
import type { GwenErrorPayload, GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { GwenEngine } from "../../src/engine/engine-types";
import { onCleanup } from "../../src/index";
import { defineActor, definePrefab, useChildren, useEntityId } from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import { defineSystem } from "../../src/system/index";
import { createRealEngine } from "./harness.js";

const Body = defineComponent({
  name: "ScopeDisposeFailureBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

const boomA = new Error("boom a");
const boomB = new Error("boom b");
const boomC = new Error("boom c");
const SCOPE_LOG = "cleanup threw during scope dispose";
const DESPAWN_LOG = "cleanup threw during despawn";

interface Sinks {
  entries: GwenLogEntry[];
  events: GwenErrorPayload[];
}

/** A real engine whose logger and error bus deliver into the sinks, disposed after `body`. */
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

function loggedErrors(entries: GwenLogEntry[], message: string): unknown[] {
  return entries
    .filter((entry) => entry.level === "error" && entry.message === message)
    .map((entry) => entry.payload?.error);
}

function attempt(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    return error;
  }
}

/** Register the cleanups `c`, `b`, `a` (run in that order). `fail` maps a name to its error. */
function registerCleanups(order: string[], fail: Record<string, Error>): void {
  for (const step of ["a", "b", "c"]) {
    onCleanup(() => {
      order.push(step);
      const error = fail[step];
      if (error) throw error;
    });
  }
}

describe("an actor despawn whose onCleanup throws", () => {
  it("runs the other cleanups, destroys the entity and rethrows that error", () =>
    withEngine(async (engine) => {
      const order: string[] = [];
      const Actor = defineActor(prefab, () => {
        registerCleanups(order, { b: boomB });
        return {};
      });
      await engine.use(Actor._plugin);
      const id = engine.run(() => Actor._plugin.spawn());
      const thrown = attempt(() => engine.run(() => Actor._plugin.despawn(id)));
      expect([thrown, order, engine.isAlive(id)]).toEqual([boomB, ["c", "b", "a"], false]);
    }));

  it("rethrows the first of two throwing cleanups and logs the second", () =>
    withEngine(async (engine, { entries }) => {
      const order: string[] = [];
      const Actor = defineActor(prefab, () => {
        registerCleanups(order, { c: boomC, a: boomA });
        return {};
      });
      await engine.use(Actor._plugin);
      const id = engine.run(() => Actor._plugin.spawn());
      const thrown = attempt(() => engine.run(() => Actor._plugin.despawn(id)));
      expect([
        thrown,
        order,
        loggedErrors(entries, SCOPE_LOG),
        loggedErrors(entries, DESPAWN_LOG),
      ]).toEqual([boomC, ["c", "b", "a"], ["Error: boom a"], []]);
    }));

  it("keeps the child error first and logs both throwing cleanups of the parent", () =>
    withEngine(async (engine, { entries }) => {
      const order: string[] = [];
      const owners = new Map<number, ChildrenHandle>();
      const Child = defineActor(prefab, () => {
        onCleanup(() => {
          throw boomA;
        });
        return {};
      });
      const Parent = defineActor(prefab, () => {
        owners.set(Number(useEntityId()), useChildren());
        registerCleanups(order, { c: boomB, a: boomC });
        return {};
      });
      await engine.use(Child._plugin);
      await engine.use(Parent._plugin);
      const parent = engine.run(() => Parent._plugin.spawn());
      engine.run(() => owners.get(Number(parent))?.add(Child));
      const thrown = attempt(() => engine.run(() => Parent._plugin.despawn(parent)));
      expect([
        thrown,
        order,
        loggedErrors(entries, DESPAWN_LOG),
        loggedErrors(entries, SCOPE_LOG),
      ]).toEqual([boomA, ["c", "b", "a"], ["Error: boom b"], ["Error: boom c"]]);
    }));
});

describe("a system unuse whose onCleanup throws", () => {
  it("runs the other cleanups and reports the first error on the bus", () =>
    withEngine(async (engine, { events, entries }) => {
      const order: string[] = [];
      const Sys = defineSystem("ScopeDisposeFailureSystem", () => {
        registerCleanups(order, { c: boomC, b: boomB });
      });
      await engine.use(Sys());
      await engine.unuse("ScopeDisposeFailureSystem");
      expect([order, events.map((event) => event.error), loggedErrors(entries, SCOPE_LOG)]).toEqual(
        [["c", "b", "a"], [boomC], ["Error: boom b"]],
      );
    }));
});
