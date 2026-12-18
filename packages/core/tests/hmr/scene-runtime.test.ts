/**
 * @file The scene HMR cases of `scene.test.ts`, on an engine started with `startScenes` and swapped
 * by `hotReplaceScene`, with the same expected values.
 */

import { afterEach, describe, expect, it } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { useActor } from "../../src/actor/runtime/use-actor";
import * as bootstrap from "../../src/bootstrap.js";
import { onCleanup } from "../../src/cleanup-context";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenPlugin } from "../../src/engine/engine-types";
import { hotReplaceScene } from "../../src/hmr-entry.js";
import { useHook } from "../../src/hooks/use-hook";
import { defineScene } from "../../src/scene/runtime/define-scene";
import type { SceneFactory } from "../../src/scene/runtime/define-scene";
import { onEnter, onExit, onPreload, useSystem } from "../../src/scene/runtime/scene-context";
import { defineComponent, Types } from "../../src/schema";
import { defineSystem, onUpdate } from "../../src/system/runtime/define-system";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "../scene/support/scene-nav-harness.js";
import { fakePreload } from "./fake-preload-plugin";

afterEach(stopEngines);

/** An engine with `plugins` installed by `engine.use`, started with `startScenes`, the first scene entered. */
async function startOn(plugins: readonly GwenPlugin[], ...scenes: SceneFactory[]) {
  const engine = await boot();
  for (const plugin of plugins) await engine.use(plugin);
  await bootstrap.startScenes(engine, manifestOf(...scenes), undefined);
  const first = scenes[0];
  if (first !== undefined) await navigatorOf(engine).replace(first.sceneName);
  return engine;
}

describe.runIf(__GWEN_DEV__)("hotReplaceScene on the scene runtime", () => {
  it("an inline actor with an installed name is swapped", async () => {
    const Hp = defineComponent({ name: "RtHp", schema: { hp: Types.f32 } });
    const HpPrefab = definePrefab([{ def: Hp, defaults: { hp: 10 } }]);
    const make = (tag: string) => {
      const Unit = defineActor("SceneUnit", HpPrefab, () => ({ tag }));
      const Arena = defineScene("Arena", () => {
        useActor(Unit);
      });
      return { Unit, Arena };
    };
    const first = make("old");
    const second = make("new");
    const third = make("third");
    const engine = await startOn([first.Unit._plugin], first.Arena);
    const id = first.Unit._plugin.spawn();

    const report = await hotReplaceScene(first.Arena, second.Arena);
    const afterFirst = first.Unit._instances.get(id)?.api;
    const again = await hotReplaceScene(second.Arena, third.Arena);
    const afterSecond = first.Unit._instances.get(id)?.api;

    expect({
      report,
      afterFirst,
      again,
      afterSecond,
      installed: engine.getStats().plugins.filter((name) => name === "SceneUnit").length,
    }).toEqual({
      report: { status: "applied", kind: "scene", name: "Arena", count: 1 },
      afterFirst: { tag: "new" },
      again: { status: "applied", kind: "scene", name: "Arena", count: 1 },
      afterSecond: { tag: "third" },
      installed: 1,
    });
  });

  it("a preload callback added to the active scene by a swap runs only at the next transition", async () => {
    const preload = fakePreload();
    const Hp = defineComponent({ name: "RtPreloadHp", schema: { hp: Types.f32 } });
    const HpPrefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);
    const make = (tag: string) => defineActor("PreloadUnit", HpPrefab, () => ({ tag }));
    const Old = make("old");
    const New = make("new");
    const Game = defineScene("Game", () => {
      useActor(Old);
    });
    const Game2 = defineScene("Game", () => {
      useActor(New);
      onPreload(() => {
        preload.ready.add("level-2");
      });
    });
    const engine = await startOn([Old._plugin], Game);
    const id = Old._plugin.spawn();

    const report = await hotReplaceScene(Game, Game2);
    const readyAfterSwap = [...preload.ready];
    await navigatorOf(engine).replace("Game");

    expect({
      report,
      readyAfterSwap,
      ready: [...preload.ready],
      api: Old._instances.get(id)?.api,
    }).toEqual({
      report: { status: "applied", kind: "scene", name: "Game", count: 1 },
      readyAfterSwap: [],
      ready: ["level-2"],
      api: { tag: "new" },
    });
  });

  it("a non-running engine returns reload engine-not-running and a stopped one applies with count 0", async () => {
    const Menu = defineScene("Menu", () => {});
    const Menu2 = defineScene("Menu", () => {});
    const engine = await startOn([], Menu);
    const stopping = engine.stop();

    const whileStopping = await hotReplaceScene(Menu, Menu2);
    await stopping;
    const afterStop = await hotReplaceScene(Menu, Menu2);

    expect({ whileStopping, afterStop }).toEqual({
      whileStopping: {
        status: "reload",
        kind: "scene",
        name: "Menu",
        reason: "engine-not-running",
      },
      afterStop: { status: "applied", kind: "scene", name: "Menu", count: 0 },
    });
  });

  it("the old scene scope is disposed: its useActor despawn hook is gone and the new one runs", async () => {
    const leaveLog: string[] = [];
    // Each scope's handle owns what it spawns: spawn through it, as a game does.
    const spawners = new Map<string, () => EntityId>();
    const Hp = defineComponent({ name: "RtScopeHp", schema: { hp: Types.f32 } });
    const HpPrefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);
    const make = (tag: string) => {
      const Unit = defineActor("ScopeUnit", HpPrefab, () => ({ tag }));
      const Arena = defineScene("Arena", () => {
        const handle = useActor(Unit);
        spawners.set(tag, () => handle.spawn());
        useHook("scene:beforeLeave", () => {
          leaveLog.push(tag);
        });
      });
      return { Unit, Arena };
    };
    const first = make("old");
    const second = make("new");
    const engine = await startOn([first.Unit._plugin], first.Arena);
    const id = spawners.get("old")?.();
    if (id === undefined) throw new Error("no handle for the old scene");
    const listeners = engine.getStats().hookListeners;

    const report = await hotReplaceScene(first.Arena, second.Arena);
    const listenersAfter = engine.getStats().hookListeners;
    const spawn = spawners.get("new");
    if (spawn === undefined) throw new Error("no handle for the new scene");
    const nextId = (() => {
      try {
        return spawn();
      } catch {
        return undefined;
      }
    })();
    await engine.hooks.callHook("scene:beforeLeave", "Arena");

    expect({
      report,
      listeners: listenersAfter,
      spawned: nextId !== undefined,
      oldAlive: first.Unit._instances.has(id),
      newAlive: nextId !== undefined && second.Unit._instances.has(nextId),
      leaveLog,
    }).toEqual({
      report: { status: "applied", kind: "scene", name: "Arena", count: 1 },
      listeners,
      spawned: true,
      oldAlive: false,
      newAlive: false,
      leaveLog: ["new"],
    });
  });

  it("a throwing onCleanup in the old scene scope does not stop the swap and is reported once", async () => {
    const log: string[] = [];
    const events: unknown[] = [];
    const boom = new Error("boom");
    const Menu = defineScene("Menu", () => {
      onCleanup(() => {
        throw boom;
      });
    });
    const scene = (tag: string) =>
      defineScene("Menu", () => {
        onEnter(() => {
          log.push(tag);
        });
        onCleanup(() => {
          log.push(`${tag} cleanup`);
        });
      });
    const Menu2 = scene("new");
    const Menu3 = scene("third");
    const engine = await startOn([], Menu);
    engine.errors.on((event) => {
      events.push([event.error, event.target, event.context?.hook, event.source]);
    });

    const first = await rejectionOf(hotReplaceScene(Menu, Menu2));
    const second = await rejectionOf(hotReplaceScene(Menu2, Menu3));

    expect({ first, events, second, log }).toEqual({
      first: { status: "applied", kind: "scene", name: "Menu", count: 1 },
      events: [[boom, undefined, "hot-replace", "scene:Menu"]],
      second: { status: "applied", kind: "scene", name: "Menu", count: 1 },
      log: ["new", "new cleanup", "third"],
    });
  });

  it("a new factory that throws after a throwing onCleanup keeps the factory error and reports the cleanup error apart", async () => {
    const log: string[] = [];
    const events: unknown[] = [];
    const factoryError = new Error("factory boom");
    const cleanupError = new Error("cleanup boom");
    const Menu = defineScene("Menu", () => {
      onEnter(() => {
        log.push("old");
      });
    });
    const Broken = defineScene("Menu", () => {
      onCleanup(() => {
        throw cleanupError;
      });
      throw factoryError;
    });
    const Fixed = defineScene("Menu", () => {
      onEnter(() => {
        log.push("fixed");
      });
    });
    const engine = await startOn([], Menu);
    engine.errors.on((event) => {
      events.push([event.error, event.context?.hook, event.source, event.context?.phase]);
    });

    const report = await rejectionOf(hotReplaceScene(Menu, Broken));
    const fixed = await rejectionOf(hotReplaceScene(Menu, Fixed));

    expect({ report, events, fixed, log }).toEqual({
      report: { status: "applied", kind: "scene", name: "Menu", count: 0 },
      events: [
        [cleanupError, "hot-replace", "scene:Menu", undefined],
        [factoryError, undefined, "Menu", "setup"],
      ],
      fixed: { status: "applied", kind: "scene", name: "Menu", count: 1 },
      log: ["old", "fixed"],
    });
  });

  it("a unuse rejected with CORE:PLUGIN_IN_USE reports reload plugin-in-use", async () => {
    const log: string[] = [];
    const Gone = defineSystem("gone", () => {
      onUpdate(() => {});
    });
    const Level = defineScene("Level", () => {
      useSystem(Gone());
      onExit(() => {
        log.push("exit");
      });
    });
    const Level2 = defineScene("Level", () => {});
    const engine = await startOn([], Level);
    await engine.use({ name: "holder", requires: { plugins: ["gone"] }, setup() {} });

    const report = await hotReplaceScene(Level, Level2);

    expect({
      report,
      current: navigatorOf(engine).current,
      installed: engine.getStats().plugins.includes("gone"),
      log,
    }).toEqual({
      report: {
        status: "reload",
        kind: "scene",
        name: "Level",
        reason: "plugin-in-use",
        detail: "gone",
      },
      current: "Level",
      installed: true,
      log: [],
    });
  });

  it("an inline actor spawned by onEnter is swapped before the new scene enters", async () => {
    const Hp = defineComponent({ name: "RtEnterHp", schema: { hp: Types.f32 } });
    const HpPrefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);
    const spawned: EntityId[] = [];
    const make = (tag: string) => {
      const Unit = defineActor("EnterUnit", HpPrefab, () => ({ tag }));
      const Arena = defineScene("Arena", () => {
        const handle = useActor(Unit);
        onEnter(() => {
          spawned.push(handle.spawn());
        });
      });
      return { Unit, Arena };
    };
    const first = make("old");
    const second = make("new");
    const engine = await startOn([first.Unit._plugin], first.Arena);

    const report = await hotReplaceScene(first.Arena, second.Arena);
    const last = spawned[spawned.length - 1];

    expect({
      report,
      current: navigatorOf(engine).current,
      spawned: spawned.length,
      api: last === undefined ? undefined : first.Unit._instances.get(last)?.api,
    }).toEqual({
      report: { status: "applied", kind: "scene", name: "Arena", count: 1 },
      current: "Arena",
      spawned: 2,
      api: { tag: "new" },
    });
  });
});

describe("a pool on the scene runtime", () => {
  it("a pool acquired in onEnter is still active in onExit", async () => {
    const Hp = defineComponent({ name: "RtPoolHp", schema: { hp: Types.f32 } });
    const Unit = defineActor(
      "PoolUnit",
      definePrefab([{ def: Hp, defaults: { hp: 1 } }]),
      () => ({}),
    );
    const definition = defineActorPool(Unit, { size: 2 });
    let activeAtExit = -1;
    const Arena = defineScene("Arena", () => {
      const pool = useActorPool(definition);
      onEnter(() => {
        pool.acquire();
      });
      onExit(() => {
        activeAtExit = pool.stats().active;
      });
    });
    const Other = defineScene("Other", () => {});
    const engine = await boot();
    await engine.use(Unit._plugin);
    await engine.use(definition.plugin);
    await bootstrap.startScenes(engine, manifestOf(Arena, Other), undefined);
    await navigatorOf(engine).replace("Arena");

    await navigatorOf(engine).replace("Other");

    expect(activeAtExit).toBe(1);
  });
});
