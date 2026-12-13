/** On real wasm, an actor spawn that throws leaves no entity, no scope, no instance and no child. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import type { GwenPlugin } from "../../src/engine/engine-types";
import type { GwenEngine } from "../../src/engine/types/engine";
import { CoreErrorCodes } from "../../src/engine/engine-errors";
import { onCleanup, useHook } from "../../src/index";
import {
  defineActor,
  definePrefab,
  onDestroy,
  onStart,
  useActor,
  useChildren,
  useEntityId,
} from "../../src/actor/index";
import type { PlaceHandle } from "../../src/actor/runtime/types";
import { useQuery } from "../../src/system/index";
import { createRealEngine } from "./harness.js";

const Marker = defineComponent({
  name: "SpawnFailureMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Body = defineComponent({
  name: "SpawnFailureBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

type ActorDef = Parameters<typeof useActor>[0];

/** What a test reads back: the lifecycle log, the listener ticks and the entity hooks. */
interface Trace {
  log: string[];
  ticks: number;
  spawned: number;
  destroyed: number;
}

/** Count `entity:spawn` and `entity:destroy` on `engine` from now on. */
function traceOf(engine: GwenEngine): Trace {
  const trace: Trace = { log: [], ticks: 0, spawned: 0, destroyed: 0 };
  engine.hooks.hook("entity:spawn", () => {
    trace.spawned += 1;
  });
  engine.hooks.hook("entity:destroy", () => {
    trace.destroyed += 1;
  });
  return trace;
}

/**
 * An actor that registers `onCleanup`, `onDestroy`, a frame listener and an `onStart`,
 * then throws `error` in its factory or in a first `onStart`.
 */
function failingActor(trace: Trace, error: Error, where: "factory" | "onStart") {
  return defineActor(prefab, (): object => {
    onCleanup(() => trace.log.push("onCleanup"));
    onDestroy(() => trace.log.push("onDestroy"));
    useHook("engine:before-update", () => {
      trace.ticks += 1;
    });
    if (where === "onStart") {
      onStart(() => {
        throw error;
      });
    }
    onStart(() => trace.log.push("onStart"));
    if (where === "factory") throw error;
    return {};
  });
}

/** An actor that logs `<name> onDestroy`. */
function recordingActor(log: string[], name: string) {
  return defineActor(prefab, () => {
    onDestroy(() => log.push(`${name} onDestroy`));
    return {};
  });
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

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(body: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

function withTwoEngines(body: (first: GwenEngine, second: GwenEngine) => Promise<void>) {
  return withEngine((first) => withEngine((second) => body(first, second)));
}

async function install(engine: GwenEngine, ...defs: { readonly _plugin: GwenPlugin }[]) {
  for (const def of defs) await engine.use(def._plugin);
}

function countOf(engine: GwenEngine, def: ActorDef): number {
  return engine.run(() => useActor(def).count());
}

function entities(engine: GwenEngine): number {
  return engine.getStats().entityCount;
}

function spawnOn(engine: GwenEngine, def: ActorDef): unknown {
  return thrownBy(() => engine.run(() => useActor(def).spawn(undefined)));
}

describe("an actor spawn that fails", () => {
  it("a factory that throws leaves no entity, no instance and no listener", () =>
    withEngine(async (engine) => {
      const trace = traceOf(engine);
      const boom = new Error("boom");
      const Actor = failingActor(trace, boom, "factory");
      await install(engine, Actor);
      const before = entities(engine);
      const thrown = spawnOn(engine, Actor);
      await engine.advance(1 / 60);
      expect(thrown).toBe(boom);
      expect([countOf(engine, Actor), entities(engine) - before, trace.ticks]).toEqual([0, 0, 0]);
    }));

  it("a factory that throws runs the onDestroy and onCleanup it registered, and no onStart", () =>
    withEngine(async (engine) => {
      const trace = traceOf(engine);
      const Actor = failingActor(trace, new Error("boom"), "factory");
      await install(engine, Actor);
      spawnOn(engine, Actor);
      expect(trace.log).toEqual(["onDestroy", "onCleanup"]);
    }));

  it("a failed spawn fires entity:destroy for the entity it fired entity:spawn for", () =>
    withEngine(async (engine) => {
      const trace = traceOf(engine);
      const Actor = failingActor(trace, new Error("boom"), "factory");
      await install(engine, Actor);
      spawnOn(engine, Actor);
      expect([trace.spawned, trace.destroyed]).toEqual([1, 1]);
    }));

  it("an onStart that throws rolls the spawn back and skips the next onStart", () =>
    withEngine(async (engine) => {
      const trace = traceOf(engine);
      const boom = new Error("boom");
      const Actor = failingActor(trace, boom, "onStart");
      await install(engine, Actor);
      const before = entities(engine);
      const thrown = spawnOn(engine, Actor);
      await engine.advance(1 / 60);
      expect(thrown).toBe(boom);
      expect([countOf(engine, Actor), entities(engine) - before, trace.ticks, trace.log]).toEqual([
        0,
        0,
        0,
        ["onDestroy", "onCleanup"],
      ]);
    }));

  it("an onStart that throws inside a chunk loop despawns the actor", () =>
    withEngine(async (engine) => {
      const trace = traceOf(engine);
      const boom = new Error("boom");
      const Actor = failingActor(trace, boom, "onStart");
      await install(engine, Actor);
      const before = entities(engine);
      const leave = inOpenLoop(engine, () => engine.run(() => useActor(Actor).spawn()));
      await engine.advance(1 / 60);
      expect(leave).toBe(boom);
      // 1 = the marker entity of the loop.
      expect([countOf(engine, Actor), entities(engine) - before, trace.ticks]).toEqual([0, 1, 0]);
    }));

  it("an onStart that throws inside a chunk loop despawns the children, with two engines installed", () =>
    withTwoEngines(async (first, second) => {
      const boom = new Error("boom");
      const Child = recordingActor([], "child");
      const Parent = defineActor(prefab, () => {
        useChildren().add(Child);
        onStart(() => {
          throw boom;
        });
        return {};
      });
      await install(first, Child, Parent);
      await install(second, Child, Parent);
      const leave = inOpenLoop(second, () => second.run(() => useActor(Parent).spawn()));
      expect(leave).toBe(boom);
      expect([countOf(second, Parent), countOf(second, Child)]).toEqual([0, 0]);
    }));

  it("an actor that despawns itself and then throws runs onDestroy once, inside a chunk loop", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const boom = new Error("boom");
      const self: { def?: ActorDef } = {};
      const Actor = defineActor(prefab, (): object => {
        onDestroy(() => log.push("onDestroy"));
        onCleanup(() => {
          throw new Error("cleanup boom");
        });
        const id = useEntityId();
        // The cleanup error comes out of despawn(); the factory throws its own error after.
        const def = self.def;
        if (def) thrownBy(() => useActor(def).despawn(id));
        throw boom;
      });
      self.def = Actor;
      await install(engine, Actor);
      const before = entities(engine);
      const leave = inOpenLoop(engine, () => engine.run(() => useActor(Actor).spawn()));
      expect(leave).toBe(boom);
      // 1 = the marker entity of the loop.
      expect([log, countOf(engine, Actor), entities(engine) - before]).toEqual([
        ["onDestroy"],
        0,
        1,
      ]);
    }));

  it("spawnOnce with a throwing factory leaves no entity and the next call spawns", () =>
    withEngine(async (engine) => {
      let fail = true;
      const Actor = defineActor(prefab, (): object => {
        if (fail) throw new Error("boom");
        return {};
      });
      await install(engine, Actor);
      const before = entities(engine);
      thrownBy(() => engine.run(() => useActor(Actor).spawnOnce()));
      fail = false;
      engine.run(() => useActor(Actor).spawnOnce());
      expect([countOf(engine, Actor), entities(engine) - before]).toEqual([1, 1]);
    }));

  it("a failure in the teardown of the rollback does not replace the original error", () =>
    withEngine(async (engine) => {
      const boom = new Error("boom");
      let destroyRuns = 0;
      const Actor = defineActor(prefab, (): object => {
        onCleanup(() => {
          throw new Error("cleanup boom");
        });
        onDestroy(() => {
          destroyRuns += 1;
          throw new Error("destroy boom");
        });
        throw boom;
      });
      await install(engine, Actor);
      const before = entities(engine);
      const thrown = spawnOn(engine, Actor);
      expect(thrown).toBe(boom);
      expect([destroyRuns, entities(engine) - before]).toEqual([1, 0]);
    }));

  it("a spawn that fails before its factory leaves no entity", () =>
    withEngine(async (engine) => {
      // The light engine takes 128 user component types; the prefab holds the 129th.
      const filler = engine.createEntity();
      for (let i = 0; i < 128; i += 1) {
        const def = defineComponent({ name: `SpawnFailureType${i}`, schema: { v: Types.f32 } });
        engine.addComponent(filler, def, { v: i });
      }
      const Over = defineComponent({ name: "SpawnFailureOver", schema: { v: Types.f32 } });
      let factoryRuns = 0;
      const Actor = defineActor(definePrefab([{ def: Over, defaults: { v: 0 } }]), () => {
        factoryRuns += 1;
        return {};
      });
      await install(engine, Actor);
      const before = entities(engine);
      const thrown = spawnOn(engine, Actor);
      expect([thrown, factoryRuns, entities(engine) - before]).toMatchObject([
        { code: CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED },
        0,
        0,
      ]);
    }));

  it("a parent whose factory throws takes the children it already added", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const boom = new Error("boom");
      const Child = recordingActor(log, "child");
      const Parent = defineActor(prefab, (): object => {
        useChildren().add(Child);
        throw boom;
      });
      await install(engine, Child, Parent);
      const before = entities(engine);
      expect(spawnOn(engine, Parent)).toBe(boom);
      expect([countOf(engine, Child), countOf(engine, Parent), entities(engine) - before]).toEqual([
        0, 0, 0,
      ]);
      expect(log).toEqual(["child onDestroy"]);
    }));

  it("a child whose factory throws leaves neither the child nor its parent", () =>
    withEngine(async (engine) => {
      const childErr = new Error("child boom");
      const Child = defineActor(prefab, (): object => {
        throw childErr;
      });
      const Parent = defineActor(prefab, () => {
        useChildren().add(Child);
        return {};
      });
      await install(engine, Child, Parent);
      const before = entities(engine);
      expect(spawnOn(engine, Parent)).toBe(childErr);
      expect([countOf(engine, Child), countOf(engine, Parent), entities(engine) - before]).toEqual([
        0, 0, 0,
      ]);
    }));

  it("useChildren().add whose placement throws despawns the child it spawned", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const err = new Error("parent not spawned");
      const badParent: PlaceHandle<unknown> = {
        get entityId(): EntityId {
          throw err;
        },
        api: undefined,
        moveTo() {},
        despawn() {},
      };
      const Child = recordingActor(log, "child");
      const Parent = defineActor(prefab, () => {
        useChildren().add(Child, { at: [1, 2], parent: badParent });
        return {};
      });
      await install(engine, Child, Parent);
      const before = entities(engine);
      expect(spawnOn(engine, Parent)).toBe(err);
      expect([countOf(engine, Child), entities(engine) - before, log]).toEqual([
        0,
        0,
        ["child onDestroy"],
      ]);
    }));

  it("after a failed spawn the next spawn works and is the only instance", () =>
    withEngine(async (engine) => {
      let fail = true;
      const Actor = defineActor(prefab, (): object => {
        if (fail) throw new Error("boom");
        return {};
      });
      await install(engine, Actor);
      const before = entities(engine);
      spawnOn(engine, Actor);
      fail = false;
      const id = engine.run(() => useActor(Actor).spawn());
      expect([engine.isAlive(id), countOf(engine, Actor), entities(engine) - before]).toEqual([
        true,
        1,
        1,
      ]);
    }));

  it("two engines: a failed spawn on one leaves the other engine alone", () =>
    withTwoEngines(async (first, second) => {
      let fail = false;
      const Actor = defineActor(prefab, (): object => {
        if (fail) throw new Error("boom");
        return {};
      });
      await install(first, Actor);
      await install(second, Actor);
      first.run(() => useActor(Actor).spawn());
      const before = [entities(first), entities(second)];
      fail = true;
      spawnOn(second, Actor);
      expect([
        countOf(first, Actor),
        countOf(second, Actor),
        entities(first) - (before[0] ?? 0),
        entities(second) - (before[1] ?? 0),
      ]).toEqual([1, 0, 0, 0]);
    }));
});
