/** On real wasm, `onFactoryEnd` runs once per factory, after it and before every `onStart`. */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { GwenPlugin } from "../../src/engine/engine-types";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup, useHook } from "../../src/index";
import * as actorEntry from "../../src/actor/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onStart,
  useActor,
  useActorPool,
  useChildren,
  useEntityId,
  useTransform,
} from "../../src/actor/index";
import type { ChildrenHandle, PlaceHandle, VoidFn } from "../../src/actor/index";
import { useComponent, useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

/** Read as optional: a missing export then fails the assertion of a test, not its import. */
const surface: { onFactoryEnd?: (fn: VoidFn) => void } = actorEntry;

function onFactoryEnd(fn: VoidFn): void {
  surface.onFactoryEnd?.(fn);
}

const Marker = defineComponent({
  name: "FactoryEndMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Health = defineComponent({
  name: "FactoryEndHealth",
  schema: { hp: Types.f32, max: Types.f32 },
  defaults: { hp: 1, max: 100 },
});

const prefab = definePrefab([{ def: Health, defaults: { hp: 1 } }]);

type ActorDef = Parameters<typeof useActor>[0];

const OUTSIDE = { code: "CORE:OUTSIDE_ACTOR_CONTEXT", composable: "onFactoryEnd" };

/** Build a real engine, run `body` on it, then dispose the engine. */
async function withEngine(
  body: (engine: GwenEngine, handle: RealEngineHandle) => Promise<void>,
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle.engine, handle);
  } finally {
    await handle.dispose();
  }
}

async function install(engine: GwenEngine, ...defs: { readonly _plugin: GwenPlugin }[]) {
  for (const def of defs) await engine.use(def._plugin);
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

function countOf(engine: GwenEngine, def: ActorDef): number {
  return engine.run(() => useActor(def).count());
}

function entities(engine: GwenEngine): number {
  return engine.getStats().entityCount;
}

function spawnOn(engine: GwenEngine, def: ActorDef): unknown {
  return thrownBy(() => engine.run(() => useActor(def).spawn(undefined)));
}

async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) await engine.advance(1 / 60);
}

/** An actor whose first `onFactoryEnd` callback throws `error`, after its `onStart`. */
function failingActor(log: string[], ticks: { count: number }, error: Error) {
  return defineActor(prefab, () => {
    onCleanup(() => log.push("onCleanup"));
    onDestroy(() => log.push("onDestroy"));
    useHook("engine:before-update", () => {
      ticks.count += 1;
    });
    onStart(() => log.push("onStart"));
    onFactoryEnd(() => {
      throw error;
    });
    onFactoryEnd(() => log.push("next factory end"));
    return {};
  });
}

describe("onFactoryEnd", () => {
  it("factory end runs before an earlier onStart", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      /** A plugin composable. */
      const usePluginPart = () => onFactoryEnd(() => log.push("factory end"));
      const Actor = defineActor(prefab, () => {
        onStart(() => log.push("onStart"));
        usePluginPart();
        log.push("factory");
        return {};
      });
      await install(engine, Actor);
      engine.run(() => useActor(Actor).spawn());
      expect(log).toEqual(["factory", "factory end", "onStart"]);
    }));

  it("two callbacks run in order", () =>
    withEngine(async (engine) => {
      const seen: [string, unknown][] = [];
      const Actor = defineActor(prefab, () => {
        onFactoryEnd(function (this: unknown) {
          seen.push(["first", this]);
        });
        onFactoryEnd(function (this: unknown) {
          seen.push(["second", this]);
        });
        return {};
      });
      await install(engine, Actor);
      engine.run(() => useActor(Actor).spawn());
      expect(seen).toEqual([
        ["first", undefined],
        ["second", undefined],
      ]);
    }));

  it("it reads the pose and rows of the spawn", () =>
    withEngine(async (engine, handle) => {
      const Posed = definePrefab([{ def: Health, defaults: { hp: 2 } }], {
        init: (props: { hp: number }, set) => {
          set.row(Health).hp = props.hp;
        },
      });
      const seen: unknown[] = [];
      const ids: EntityId[] = [];
      const Actor = defineActor(Posed, (_props: { hp: number }) => {
        const id = useEntityId();
        const transform = useTransform();
        onFactoryEnd(() => {
          const wasm = handle.bridge.engine();
          const idx = entityIndex(id);
          ids.push(id);
          seen.push({
            at: [wasm.get_entity_local_x?.(idx), wasm.get_entity_local_y?.(idx)],
            rotation: wasm.get_entity_local_rotation?.(idx),
            parented: transform.hasParent,
            health: engine.getComponent(id, Health),
          });
        });
        return {};
      });
      await install(engine, Actor);
      const root = engine.run(() =>
        useActor(Actor).spawn({ hp: 7 }, { at: [3, 4], rotation: 0.5 }),
      );
      engine.run(() =>
        useActor(Actor).spawn({ hp: 9 }, { at: [5, 6], parent: { entityId: root } }),
      );
      expect(seen).toEqual([
        { at: [3, 4], rotation: 0.5, parented: false, health: { hp: 7, max: 100 } },
        { at: [5, 6], rotation: 0, parented: true, health: { hp: 9, max: 100 } },
      ]);
    }));

  it("a throw aborts the spawn", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const ticks = { count: 0 };
      const boom = new Error("boom");
      const Actor = failingActor(log, ticks, boom);
      await install(engine, Actor);
      const before = entities(engine);
      const thrown = spawnOn(engine, Actor);
      await frames(engine, 1);
      expect(thrown).toBe(boom);
      expect([countOf(engine, Actor), entities(engine) - before, ticks.count, log]).toEqual([
        0,
        0,
        0,
        ["onDestroy", "onCleanup"],
      ]);
    }));

  it("a throw aborts in a chunk loop", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const ticks = { count: 0 };
      const boom = new Error("boom");
      const Actor = failingActor(log, ticks, boom);
      await install(engine, Actor);
      const before = entities(engine);
      const leave = inOpenLoop(engine, () => engine.run(() => useActor(Actor).spawn()));
      await frames(engine, 1);
      expect(leave).toBe(boom);
      // 1 = the marker entity of the loop.
      expect([countOf(engine, Actor), entities(engine) - before, ticks.count, log]).toEqual([
        0,
        1,
        0,
        ["onDestroy", "onCleanup"],
      ]);
    }));

  it("it runs once per spawn", () =>
    withEngine(async (engine) => {
      let calls = 0;
      const Actor = defineActor(prefab, () => {
        onFactoryEnd(() => {
          calls += 1;
        });
        return {};
      });
      await install(engine, Actor);
      engine.run(() => useActor(Actor).spawn());
      await frames(engine, 3);
      expect(calls).toBe(1);
    }));

  it("it waits for the chunk loop to end", () =>
    withEngine(async (engine) => {
      const seen: (string | undefined)[] = [];
      let child: PlaceHandle<{ name: string }> | undefined;
      let children: ChildrenHandle | undefined;
      const Child = defineActor(prefab, () => {
        onFactoryEnd(() => seen.push(child?.api.name));
        return { name: "child" };
      });
      const Parent = defineActor(prefab, () => {
        children = useChildren();
        return {};
      });
      await install(engine, Child, Parent);
      engine.run(() => useActor(Parent).spawn());
      let inside = -1;
      const leave = inOpenLoop(engine, () => {
        child = engine.run(() => children?.add(Child));
        inside = seen.length;
      });
      await frames(engine, 2);
      expect([leave, inside, seen]).toEqual([undefined, 0, ["child"]]);
    }));

  it("a pool reuse does not run it again", () =>
    withEngine(async (engine) => {
      let calls = 0;
      const Actor = defineActor(prefab, () => {
        onFactoryEnd(() => {
          calls += 1;
        });
        return {};
      });
      await install(engine, Actor);
      const definition = defineActorPool(Actor, { size: 1 });
      await engine.use(definition.plugin);
      const pool = engine.run(() => useActorPool(definition));
      const id = pool.acquire();
      pool.release(id);
      await frames(engine, 1);
      const reused = pool.acquire();
      await frames(engine, 2);
      expect([reused === id, calls]).toEqual([true, 1]);
    }));

  it("each engine runs its own", () =>
    withEngine((first) =>
      withEngine(async (second) => {
        const log: string[] = [];
        const Actor = defineActor(prefab, (props: { engine: string }) => {
          onFactoryEnd(() => log.push(props.engine));
          return {};
        });
        await install(first, Actor);
        await install(second, Actor);
        second.run(() => useActor(Actor).spawn({ engine: "second" }));
        first.run(() => useActor(Actor).spawn({ engine: "first" }));
        await frames(first, 1);
        await frames(second, 1);
        expect(log).toEqual(["second", "first"]);
      }),
    ));

  it("a call outside a factory throws", () =>
    withEngine(async (engine) => {
      const outside = thrownBy(() => onFactoryEnd(() => {}));
      const inRun = thrownBy(() => engine.run(() => onFactoryEnd(() => {})));
      expect([outside, inRun]).toMatchObject([OUTSIDE, OUTSIDE]);
    }));

  it("a call inside the callback aborts", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Late = defineActor(prefab, () => {
        onFactoryEnd(() => onFactoryEnd(() => log.push("late")));
        return {};
      });
      // The system-layer actor slot, which `useComponent(def)` reads, is empty too.
      const Reader = defineActor(prefab, () => {
        onFactoryEnd(() => useComponent(Health));
        return {};
      });
      const parentOf = (child: ActorDef) =>
        defineActor(prefab, () => {
          useChildren().add(child);
          return {};
        });
      const LateParent = parentOf(Late);
      const ReaderParent = parentOf(Reader);
      await install(engine, Late, Reader, LateParent, ReaderParent);
      const before = entities(engine);
      const thrown = [
        spawnOn(engine, Late),
        spawnOn(engine, LateParent),
        spawnOn(engine, ReaderParent),
      ];
      expect(thrown).toMatchObject([
        OUTSIDE,
        OUTSIDE,
        { code: OUTSIDE.code, composable: "useComponent" },
      ]);
      expect([
        countOf(engine, Late),
        countOf(engine, Reader),
        countOf(engine, LateParent),
        countOf(engine, ReaderParent),
        entities(engine) - before,
        log,
      ]).toEqual([0, 0, 0, 0, 0, []]);
    }));

  it("instance keys are unchanged and a used list is dropped", () =>
    withEngine(async (engine) => {
      let calls = 0;
      const Plain = defineActor(prefab, () => ({}));
      const Used = defineActor(prefab, () => {
        onFactoryEnd(() => {
          calls += 1;
        });
        return {};
      });
      await install(engine, Plain, Used);
      const plain = engine.run(() => useActor(Plain).spawn());
      const used = engine.run(() => useActor(Used).spawn());
      const keys = [
        "_destroy",
        "_disable",
        "_enable",
        "_pending",
        "_release",
        "_reset",
        "_scope",
        "_start",
        "api",
        "entityId",
        ...(__GWEN_DEV__ ? ["_props"] : []),
      ].sort();
      expect({
        keys: Object.keys(Plain._instances.get(plain) ?? {}).sort(),
        calls,
        left: Used._instances.get(used)?._factoryEnd,
      }).toEqual({ keys, calls: 1, left: undefined });
    }));
});
