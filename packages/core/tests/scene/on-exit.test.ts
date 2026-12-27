/** @file The actors and pools of a scene live through `onExit` and end right after. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  useActor,
  useActorPool,
} from "../../src/actor/index.js";
import type { ActorPool } from "../../src/actor/index.js";
import { startScenes } from "../../src/bootstrap.js";
import { hotReplaceScene } from "../../src/hmr-entry.js";
import { onCleanup, useHook } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene, onEnter, onExit, useSystem } from "../../src/scene-entry.js";
import { defineSystem } from "../../src/system/index.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    /** What an `onDestroy` of the exit tests sends. */
    "on-exit:gone": (who: string) => void;
  }
}

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("OnExitValue"), defaults: { value: 1 } }]);

/** An actor that records `destroy:<tag>` in `log` when it ends. */
function recorded(tag: string, log: string[]) {
  return defineActor(`OnExit-${tag}`, Prefab, () => {
    onDestroy(() => void log.push(`destroy:${tag}`));
  });
}

async function install(engine: GwenEngine, ...parts: Parameters<GwenEngine["use"]>[0][]) {
  for (const part of parts) await engine.use(part);
}

/** A debug engine and the entries its logger got. */
async function debugEngine() {
  const entries: GwenLogEntry[] = [];
  const engine = await boot({
    debug: true,
    logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
  });
  const warnings = (): string[] =>
    entries.map((entry) => entry.message).filter((message) => message.includes("[auto-cleanup]"));
  return { engine, warnings };
}

describe("scene exit and the actors of the scene", () => {
  it("onExit reads hero and pool around an await", async () => {
    const engine = await boot();
    const Hero = defineActor("OnExitHero", Prefab, () => ({ hp: 3 }));
    const Shot = defineActor("OnExitShot", Prefab, () => {});
    const Shots = defineActorPool(Shot, { size: 2 });
    await install(engine, Hero._plugin, Shot._plugin, Shots.plugin);
    const reads: unknown[] = [];
    let heroesInNext = -1;
    const Level = defineScene("Level", () => {
      const hero = useActor(Hero);
      const shots = useActorPool(Shots);
      onEnter(() => {
        hero.spawn();
        shots.acquire();
      });
      onExit(async () => {
        const read = (): void => {
          reads.push([hero.count(), hero.getAll().length, hero.hp, shots.stats().active]);
        };
        read();
        await Promise.resolve();
        read();
      });
    });
    const Next = defineScene("Next", () => {
      const hero = useActor(Hero);
      onEnter(() => void (heroesInNext = hero.count()));
    });
    await startScenes(engine, manifestOf(Level, Next), "Level");

    await navigatorOf(engine).replace("Next");

    expect({ reads, heroesInNext }).toEqual({
      reads: [
        [1, 1, 3, 1],
        [1, 1, 3, 1],
      ],
      heroesInNext: 0,
    });
  });

  it("onDestroy runs after onExit, even a failing one", async () => {
    const fails = new Error("onExit failed");
    const exits = {
      plain: () => {},
      throwing: () => {
        throw fails;
      },
      rejecting: async () => {
        await Promise.resolve();
        throw fails;
      },
    };
    const seen: Record<string, unknown> = {};
    for (const [mode, end] of Object.entries(exits)) {
      const engine = await boot();
      const log: string[] = [];
      const First = recorded("first", log);
      const Second = recorded("second", log);
      const Shot = recorded("pooled", log);
      const Shots = defineActorPool(Shot, { size: 2 });
      await install(engine, First._plugin, Second._plugin, Shot._plugin, Shots.plugin);
      let pool: ActorPool<void, void> | undefined;
      const Level = defineScene("Level", () => {
        const first = useActor(First);
        const second = useActor(Second);
        const shots = useActorPool(Shots);
        pool = shots;
        onEnter(() => {
          second.spawn();
          first.spawn();
          shots.acquire();
        });
        onExit(() => {
          log.push("exit");
          return end();
        });
      });
      await startScenes(
        engine,
        manifestOf(
          Level,
          defineScene("Next", () => {}),
        ),
        "Level",
      );

      await navigatorOf(engine).replace("Next");

      seen[mode] = {
        log: [...log],
        alive: engine.run(() => useActor(First).count() + useActor(Second).count()),
        active: pool?.stats().active,
      };
    }

    const ended = {
      log: ["exit", "destroy:first", "destroy:second", "destroy:pooled"],
      alive: 0,
      active: 0,
    };
    expect(seen).toEqual({ plain: ended, throwing: ended, rejecting: ended });
  });

  it.runIf(__GWEN_DEV__)("only a handle left alive warns, once", async () => {
    const { engine, warnings } = await debugEngine();
    const log: string[] = [];
    const Cleared = recorded("cleared", log);
    const Left = recorded("left", log);
    const Kept = recorded("kept", log);
    await install(engine, Cleared._plugin, Left._plugin, Kept._plugin);
    const System = defineSystem("OnExitWarnSystem", () => {
      onCleanup(() => void log.push("system removed"));
    });
    const Level = defineScene("Level", () => {
      const cleared = useActor(Cleared);
      const left = useActor(Left);
      onEnter(() => {
        cleared.spawn();
        left.spawn();
        left.spawn();
      });
      onExit(() => cleared.despawnAll());
    });
    /** A scene with one `Kept` actor, left in place by the swap and by the dropped sleeper. */
    const keeping = (name: string, options?: { keepAlive: true }) =>
      defineScene(
        name,
        () => {
          const kept = useActor(Kept);
          useSystem(System());
          onEnter(() => void kept.spawn());
          onExit(() => void log.push("exit"));
        },
        options,
      );
    const Arena = keeping("Arena");
    const Town = keeping("Town", { keepAlive: true });
    await startScenes(
      engine,
      manifestOf(
        Level,
        Arena,
        Town,
        defineScene("House", () => {}),
        defineScene("Away", () => {}),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    await navigator.replace("Arena");
    const leftAlive = warnings();
    log.length = 0;
    await hotReplaceScene(Arena, keeping("Arena"));
    const swapped = [...log];
    await navigator.replace("Town");
    const beforeDrop = warnings().length;
    log.length = 0;
    await navigator.push("House");
    await navigator.replace("Away", undefined, { clearHistory: true });

    expect({
      leftAlive,
      swapped,
      dropped: log,
      laterWarnings: warnings().slice(beforeDrop),
    }).toEqual({
      leftAlive: [
        '[auto-cleanup] 2 instance(s) of "OnExit-left" were not despawned before scene exit — ' +
          "cleaned up automatically. Add onExit(() => actor.despawnAll()) to silence this warning.",
      ],
      swapped: ["exit", "system removed", "destroy:kept"],
      dropped: ["exit", "system removed", "destroy:kept"],
      laterWarnings: [],
    });
  });

  it("actors made in onExit end with the others", async () => {
    const engine = await boot();
    const log: string[] = [];
    const Hero = recorded("hero", log);
    const Shot = recorded("shot", log);
    const Shots = defineActorPool(Shot, { size: 2 });
    await install(engine, Hero._plugin, Shot._plugin, Shots.plugin);
    const System = defineSystem("OnExitMadeSystem", () => {
      onCleanup(() => void log.push("system removed"));
    });
    const Level = defineScene("Level", () => {
      const hero = useActor(Hero);
      const shots = useActorPool(Shots);
      useSystem(System());
      onEnter(() => {
        hero.spawn();
        shots.acquire();
      });
      onExit(() => {
        hero.spawn();
        shots.acquire();
        log.push("exit");
      });
    });
    await startScenes(
      engine,
      manifestOf(
        Level,
        defineScene("Next", () => {}),
      ),
      "Level",
    );

    await navigatorOf(engine).replace("Next");

    expect(log).toEqual([
      "exit",
      "destroy:hero",
      "destroy:hero",
      "destroy:shot",
      "destroy:shot",
      "system removed",
    ]);
  });

  it("re-entry, overlay and stop keep actors in onExit", async () => {
    const { engine, warnings } = await debugEngine();
    const Hero = defineActor("OnExitStayHero", Prefab, () => {});
    const Cursor = defineActor("OnExitStayCursor", Prefab, () => {});
    await install(engine, Hero._plugin, Cursor._plugin);
    const reads: [string, number][] = [];
    const heroes = (): number => engine.run(() => useActor(Hero).count());
    const Level = defineScene("Level", () => {
      const hero = useActor(Hero);
      onEnter(() => void hero.spawn());
      onExit(() => void reads.push(["Level", hero.count()]));
    });
    const Pause = defineScene(
      "Pause",
      () => {
        const cursor = useActor(Cursor);
        onEnter(() => void cursor.spawn());
        onExit(() => void reads.push(["Pause", cursor.count()]));
      },
      { overlay: "modal" },
    );
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    await navigator.close("Pause");
    const under = heroes();
    await navigator.replace("Level");
    const reentered = heroes();
    const beforeStop = warnings().length;
    await engine.stop();

    expect({ reads, under, reentered, atStop: warnings().slice(beforeStop) }).toEqual({
      reads: [
        ["Pause", 1],
        ["Level", 1],
        ["Level", 1],
      ],
      under: 1,
      reentered: 1,
      atStop: [],
    });
  });

  it("the scene hears onDestroy after onExit", async () => {
    const engine = await boot();
    const log: string[] = [];
    const sends = (who: string) =>
      defineActor(`OnExitSends-${who}`, Prefab, () => {
        onDestroy(() => void engine.hooks.callHook("on-exit:gone", who));
      });
    const Hero = sends("hero");
    const Shot = sends("shot");
    const Shots = defineActorPool(Shot, { size: 1 });
    await install(engine, Hero._plugin, Shot._plugin, Shots.plugin);
    const Ears = defineSystem("OnExitEars", () => {
      useHook("on-exit:gone", (who) => void log.push(`system:${who}`));
    });
    const Level = defineScene("Level", () => {
      const hero = useActor(Hero);
      const shots = useActorPool(Shots);
      useSystem(Ears());
      useHook("on-exit:gone", (who) => void log.push(`scene:${who}`));
      onEnter(() => {
        hero.spawn();
        shots.acquire();
      });
      onExit(() => void log.push("exit"));
    });
    await startScenes(
      engine,
      manifestOf(
        Level,
        defineScene("Next", () => {}),
      ),
      "Level",
    );

    await navigatorOf(engine).replace("Next");

    expect([log[0], log.slice(1).sort()]).toEqual([
      "exit",
      ["scene:hero", "scene:shot", "system:hero", "system:shot"],
    ]);
  });

  it("a failing actor cleanup is a scene:leave error", async () => {
    const engine = await boot();
    const boom = new Error("actor cleanup");
    const pooledBoom = new Error("pooled cleanup");
    const log: string[] = [];
    const Fragile = defineActor("OnExitFragile", Prefab, () => {
      onCleanup(() => {
        throw boom;
      });
    });
    const Shot = defineActor("OnExitFragileShot", Prefab, () => {
      onCleanup(() => {
        throw pooledBoom;
      });
    });
    const Shots = defineActorPool(Shot, { size: 1 });
    const Solid = recorded("solid", log);
    await install(engine, Fragile._plugin, Shot._plugin, Shots.plugin, Solid._plugin);
    const seen: unknown[] = [];
    engine.errors.on((event) => {
      seen.push([event.error, event.target, event.context?.hook, event.source]);
    });
    const Level = defineScene("Level", () => {
      const fragile = useActor(Fragile);
      const shots = useActorPool(Shots);
      const solid = useActor(Solid);
      onEnter(() => {
        fragile.spawn();
        shots.acquire();
        solid.spawn();
      });
    });
    await startScenes(
      engine,
      manifestOf(
        Level,
        defineScene("Next", () => {}),
      ),
      "Level",
    );

    await navigatorOf(engine).replace("Next");

    expect({ seen, isolated: engine.isolated().length, log }).toEqual({
      seen: [
        [boom, undefined, "scene:leave", "actor:OnExitFragile"],
        [pooledBoom, undefined, "scene:leave", "pool:OnExitFragileShot"],
      ],
      isolated: 0,
      log: ["destroy:solid"],
    });
  });
});
