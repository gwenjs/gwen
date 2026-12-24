/** `defineActor` with no prefab, on real WASM. */
import { describe, expect, it } from "vitest";
import { GwenError, type GwenLogEntry } from "@gwenjs/schema";

import {
  defineActor,
  defineActorPool,
  defineLayout,
  definePrefab,
  onDestroy,
  placeActor,
  useActor,
  useActorPool,
  useActorQuery,
  useChildren,
  useEntityId,
  useLayout,
} from "../../src/actor/index.js";
import { startScenes } from "../../src/bootstrap.js";
import { componentRegistryFor } from "../../src/engine/engine-component-registry.js";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { defineComponent, Types } from "../../src/schema.js";
import { defineSystem, onUpdate, useQuery } from "../../src/system/index.js";
import { entityIndex } from "../../src/types/entity";
import { defineZone, useZones } from "../../src/zone-entry.js";
import { defineActorWith } from "../helpers/no-prefab-callers.mjs";
import {
  frames,
  manifestOf,
  navigatorOf,
  plainScenes,
} from "../scene/support/scene-nav-harness.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

/** Run `body` on a started real engine, then dispose the engine. */
async function withEngine(
  body: (handle: RealEngineHandle) => Promise<void>,
  entries: GwenLogEntry[] = [],
): Promise<void> {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => void entries.push(entry) }] },
  });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** The definition `build` returns. A call `defineActor` refuses fails on an assertion. */
function defined<T>(build: () => T): T {
  const made: T[] = [];
  expect(() => void made.push(build()), "defineActor takes a factory alone").not.toThrow();
  const [first] = made;
  if (first === undefined) return expect.fail("defineActor returned nothing");
  return first;
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
}

/** Every awake entity of `engine`. */
function awake(engine: GwenEngine): EntityId[] {
  return [...engine.createLiveQuery([])].map((entity) => entity.id);
}

describe("defineActor with no prefab", () => {
  it("factory alone spawns", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      const ticks: string[] = [];
      const Plain = defined(() =>
        defineActor(() => {
          onUpdate(() => void ticks.push("plain"));
          return { tag: "plain" };
        }),
      );
      const Hp = defined(() => defineActor((props: { hp: number }) => ({ hp: () => props.hp })));
      const Named = defined(() =>
        defineActor("NoPrefabNamed", () => ({ tag: "named" }), { deps: [Plain] }),
      );
      await engine.use(Plain.plugin);
      await engine.use(Hp.plugin);
      await engine.use(Named.plugin);
      const plain = engine.run(() => useActor(Plain));
      const hp = engine.run(() => useActor(Hp));
      const named = engine.run(() => useActor(Named));
      const ids = [plain.spawn(), hp.spawn({ hp: 7 }), named.spawn()];
      await handle.advance(1, STEP);

      expect({
        alive: ids.map((id) => engine.isAlive(id)),
        ticks,
        api: [plain.get()?.tag, hp.get()?.hp(), named.get()?.tag],
        name: Named.__actorName__,
        deps: Named._plugin._deps,
      }).toEqual({
        alive: [true, true, true],
        ticks: ["plain"],
        api: ["plain", 7, "named"],
        name: "NoPrefabNamed",
        deps: [Plain._plugin],
      });
    }));

  it("incomplete calls throw", () => {
    const prefab = definePrefab([]);
    const factory = () => ({});
    const refused = "CORE:DEFINITION_INCOMPLETE";

    expect({
      prefab: codeOf(() => defineActorWith(prefab)),
      namePrefab: codeOf(() => defineActorWith("A", prefab)),
      name: codeOf(() => defineActorWith("A")),
      nothing: codeOf(() => defineActorWith()),
      prefabTwoFunctions: codeOf(() => defineActorWith(prefab, factory, factory)),
      nameTwoFunctions: codeOf(() => defineActorWith("A", factory, factory)),
      twoFunctions: codeOf(() => defineActorWith(factory, factory)),
      swapped: codeOf(() => defineActorWith(factory, prefab)),
      nameSwapped: codeOf(() => defineActorWith("A", factory, prefab)),
      nameSwappedOptions: codeOf(() => defineActorWith("A", factory, prefab, {})),
      nameNull: codeOf(() => defineActorWith("A", null, factory)),
      nameUndefined: codeOf(() => defineActorWith("A", undefined, factory)),
      nullFactory: codeOf(() => defineActorWith(null, factory)),
      undefinedFactory: codeOf(() => defineActorWith(undefined, factory)),
    }).toEqual({
      prefab: refused,
      namePrefab: refused,
      name: refused,
      nothing: refused,
      prefabTwoFunctions: refused,
      nameTwoFunctions: refused,
      twoFunctions: refused,
      swapped: refused,
      nameSwapped: refused,
      nameSwappedOptions: refused,
      nameNull: refused,
      nameUndefined: refused,
      nullFactory: refused,
      undefinedFactory: refused,
    });
  });

  it("pool release", async () => {
    const entries: GwenLogEntry[] = [];
    await withEngine(async (handle) => {
      const { engine } = handle;
      const ticks: EntityId[] = [];
      const Unit = defined(() =>
        defineActor(() => {
          const self = useEntityId();
          onUpdate(() => void ticks.push(self));
          return { id: self };
        }),
      );
      await engine.use(Unit.plugin);
      const Pool = defineActorPool(Unit, { size: 1 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      let queried: EntityId[] = [];
      let listed: EntityId[] = [];
      const Watch = defineSystem("NoPrefabPoolWatch", () => {
        const every = useQuery([]);
        const units = useActorQuery(Unit, every);
        onUpdate(() => {
          queried = [...every.each()].map((entity) => entity.id);
          listed = [...units].map((unit) => unit.id);
        });
      });
      await engine.use(Watch());
      const frame = async () => {
        ticks.length = 0;
        await handle.advance(1, STEP);
        return { ticks: [...ticks], queried, listed };
      };

      const id = pool.acquire();
      const held = await frame();
      pool.release(id);
      await handle.advance(1, STEP);
      const released = await frame();
      const again = pool.acquire();
      const back = await frame();

      const one = { ticks: [id], queried: [id], listed: [id] };
      expect({
        held,
        released,
        back,
        same: again === id,
        warnings: entries.filter((entry) => entry.message.includes("CORE:ACTOR_POOL")),
      }).toEqual({
        held: one,
        released: { ticks: [], queried: [], listed: [] },
        back: one,
        same: true,
        warnings: [],
      });
    }, entries);
  });

  it("keepAlive sleep", () =>
    withEngine(async ({ engine }) => {
      const ticks: EntityId[] = [];
      const spawned: EntityId[] = [];
      const Unit = defined(() =>
        defineActor(() => {
          const self = useEntityId();
          onUpdate(() => void ticks.push(self));
        }),
      );
      await engine.use(Unit.plugin);
      const Town = defineScene(
        "NoPrefabTown",
        () => {
          const units = useActor(Unit);
          // A wake runs `onEnter` again: one actor lives through the sleep.
          onEnter(() => {
            if (spawned.length === 0) spawned.push(units.spawn());
          });
        },
        { keepAlive: true },
      );
      await startScenes(engine, manifestOf(Town, ...plainScenes("NoPrefabHouse")), "NoPrefabTown");
      const frame = async () => {
        ticks.length = 0;
        await frames(engine, 1);
        return { ticks: [...ticks], awake: awake(engine) };
      };

      const before = await frame();
      await navigatorOf(engine).push("NoPrefabHouse");
      const asleep = await frame();
      await navigatorOf(engine).back();
      const after = await frame();

      const one = { ticks: spawned, awake: spawned };
      expect({ spawned: spawned.length, before, asleep, after }).toEqual({
        spawned: 1,
        before: one,
        asleep: { ticks: [], awake: [] },
        after: one,
      });
    }));

  it("zone unload", () =>
    withEngine(async ({ engine }) => {
      const spawned: EntityId[] = [];
      let destroyed = 0;
      const Unit = defined(() =>
        defineActor(() => {
          spawned.push(useEntityId());
          onDestroy(() => void (destroyed += 1));
        }),
      );
      await engine.use(Unit.plugin);
      const Layout = defineLayout(() => ({ unit: placeActor(Unit) }));
      const Zone = defineZone("NoPrefabZone", {
        area: { x: 0, y: 0, width: 10, height: 10 },
        setup() {
          useLayout(Layout);
        },
      });
      const focus = { x: 0, y: 0 };
      const World = defineScene("NoPrefabZoneWorld", () => {
        useZones([Zone], { focus: () => focus, loadDistance: 20, unloadDistance: 40 });
      });
      await startScenes(engine, manifestOf(World), "NoPrefabZoneWorld");
      await frames(engine, 4);
      const state = () => ({
        spawned: spawned.length,
        destroyed,
        alive: spawned.map((id) => engine.isAlive(id)),
      });

      const loaded = state();
      focus.x = 5000;
      await frames(engine, 4);
      const unloaded = state();

      expect({ loaded, unloaded }).toEqual({
        loaded: { spawned: 1, destroyed: 0, alive: [true] },
        unloaded: { spawned: 1, destroyed: 1, alive: [false] },
      });
    }));

  it("place", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      const Dot = defined(() => defineActor(() => {}));
      const Gun = defined(() => defineActor((_props: { dmg: number }) => {}));
      let child: EntityId | undefined;
      const Parent = defined(() =>
        defineActor(() => {
          child = useChildren().add(Dot, { at: [7, 8] }).entityId;
        }),
      );
      await engine.use(Dot.plugin);
      await engine.use(Gun.plugin);
      await engine.use(Parent.plugin);
      const dots = engine.run(() => useActor(Dot));
      const guns = engine.run(() => useActor(Gun));
      const parents = engine.run(() => useActor(Parent));
      const Layout = defineLayout(() => ({ dot: placeActor(Dot, { at: [5, 6] }) }));
      const layout = engine.run(() => useLayout(Layout, { lazy: true }));

      const spawned = dots.spawn({ at: [1, 2] });
      const withProps = guns.spawn({ dmg: 1 }, { at: [3, 4] });
      await engine.run(() => layout.load());
      parents.spawn();
      const node = (id: EntityId | undefined): string => {
        const wasm = handle.bridge.engine();
        if (id === undefined) return "no entity";
        const index = entityIndex(id);
        if (wasm.has_entity_transform?.(index) !== true) return "no node";
        return `${wasm.get_entity_local_x?.(index)},${wasm.get_entity_local_y?.(index)}`;
      };

      expect([spawned, withProps, layout.refs.dot?.entityId, child].map(node)).toEqual([
        "1,2",
        "3,4",
        "5,6",
        "7,8",
      ]);
    }));

  it("marker id", () =>
    withEngine(async ({ engine }) => {
      const Held = defineComponent({ name: "NoPrefabHeld", schema: { v: Types.f32 } });
      const Bare = defineActor(definePrefab([]), () => {});
      const Full = defineActor(definePrefab([Held]), () => {});
      const First = defined(() => defineActor(() => {}));
      const Second = defined(() => defineActor(() => {}));
      const registry = componentRegistryFor(engine);
      const start = registry.usedCount();
      const added = async (run: () => unknown): Promise<number> => {
        const before = registry.usedCount();
        await run();
        return registry.usedCount() - before;
      };
      for (const actor of [Bare, Full, First, Second]) await engine.use(actor.plugin);

      expect({
        installed: registry.usedCount() - start,
        bare: await added(() => Bare._plugin.spawn()),
        full: await added(() => Full._plugin.spawn()),
        first: await added(() => First._plugin.spawn()),
        again: await added(() => First._plugin.spawn()),
        second: await added(() => Second._plugin.spawn()),
      }).toEqual({ installed: 0, bare: 0, full: 1, first: 1, again: 0, second: 0 });

      /** A new engine holding `used` component types: what one spawn of `First` then gives. */
      const spawnAt = async (used: number) => {
        let result: unknown;
        await withEngine(async (handle) => {
          for (let i = 0; i < used; i += 1) {
            handle.engine.getOrRegisterComponent(`NoPrefabFill${i}`);
          }
          await handle.engine.use(First.plugin);
          const code = codeOf(() => handle.engine.run(() => First._plugin.spawn()));
          result = { code, used: componentRegistryFor(handle.engine).usedCount() };
        });
        return result;
      };
      expect([await spawnAt(127), await spawnAt(128)]).toEqual([
        { code: undefined, used: 128 },
        { code: "CORE:COMPONENT_TYPE_LIMIT_REACHED", used: 128 },
      ]);
    }));

  it.runIf(__GWEN_DEV__)("introspection", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      const Added = defineComponent({ name: "NoPrefabAdded", schema: { v: Types.f32 } });
      const Unit = defined(() => defineActor(() => {}));
      await engine.use(Unit.plugin);
      const Pool = defineActorPool(Unit, { size: 1 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const dormant = pool.acquire();
      pool.release(dormant);
      await handle.advance(1, STEP);
      const alive = Unit._plugin.spawn();
      const intro = engine.tryInject("introspection");
      if (intro === undefined) return expect.fail("no introspection service");
      const read = () => {
        const page = intro.entities({ offset: 0, limit: 10 });
        return {
          components: intro.snapshot().components.map((entry) => entry.name),
          alive: intro.entity(alive)?.components.map((entry) => entry.name),
          dormant: intro.entity(dormant),
          total: page.total,
          listed: page.listed,
          items: page.items.map((item) => [item.id, item.components.map((entry) => entry.name)]),
        };
      };

      const bare = read();
      engine.addComponent(alive, Added, { v: 1 });
      const added = read();

      expect({ bare, added }).toEqual({
        bare: {
          components: [],
          alive: undefined,
          dormant: undefined,
          total: 2,
          listed: 0,
          items: [],
        },
        added: {
          components: ["NoPrefabAdded"],
          alive: ["NoPrefabAdded"],
          dormant: undefined,
          total: 2,
          listed: 1,
          items: [[alive, ["NoPrefabAdded"]]],
        },
      });
    }),
  );

  it.runIf(__GWEN_DEV__)("hot swap", () =>
    withEngine(async (handle) => {
      const { engine } = handle;
      const Gained = defineComponent({ name: "NoPrefabGained", schema: { v: Types.f32 } });
      const ticks: string[] = [];
      const body = (tag: string) => () => {
        onUpdate(() => void ticks.push(tag));
        return { tag };
      };
      const Unit = defined(() => defineActor("NoPrefabSwap", body("first")));
      const WithPrefab = defineActor("NoPrefabSwap", definePrefab([Gained]), body("prefab"));
      const Back = defineActor("NoPrefabSwap", body("back"));
      await engine.use(Unit.plugin);
      const Pool = defineActorPool(Unit, { size: 2 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const units = engine.run(() => useActor(Unit));
      const live = pool.acquire();

      await hotReplaceActor(Unit, WithPrefab);
      const gained = engine.hasComponent(live, Gained);
      await hotReplaceActor(WithPrefab, Back);
      ticks.length = 0;
      await handle.advance(1, STEP);
      const kept = { ticks: [...ticks], api: units.get()?.tag, alive: engine.isAlive(live) };
      // A life born after the swap back has no component but the marker: it still goes dormant.
      const born = pool.acquire();
      pool.release(born);
      pool.release(live);
      await handle.advance(1, STEP);

      expect({
        gained,
        kept,
        keptGained: engine.hasComponent(live, Gained),
        bornGained: engine.hasComponent(born, Gained),
        awake: awake(engine),
      }).toEqual({
        gained: true,
        kept: { ticks: ["back"], api: "back", alive: true },
        keptGained: true,
        bornGained: false,
        awake: [],
      });
    }),
  );
});
