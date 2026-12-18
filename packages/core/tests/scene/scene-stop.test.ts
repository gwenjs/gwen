/**
 * @file `engine.stop()` exits and disposes every scene, top first, and never hides an error.
 * Real engines, through `startScenes`, `engine.inject("scenes")` and `engine.stop()`.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenErrorPayload, SceneExitInfo } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, definePrefab, onDestroy, useActor } from "../../src/actor/index.js";
import { onCleanup } from "../../src/index.js";
import { defineScene, onEnter, onExit } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, gate, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("SceneStopHp"), defaults: { value: 1 } }]);

/** A scene that logs its exit and its cleanup as `<name>:exit` and `<name>:cleanup`. */
function logged(
  name: string,
  log: string[],
  options?: Parameters<typeof defineScene>[2],
  infos?: SceneExitInfo[],
): SceneFactory {
  return defineScene(
    name,
    () => {
      onExit((info) => {
        log.push(`${name}:exit`);
        infos?.push(info);
      });
      onCleanup(() => void log.push(`${name}:cleanup`));
    },
    options,
  );
}

/** What `promise` ended with: `{ ok: value }` or `{ failed: error }`. */
async function settled<T>(promise: Promise<T>): Promise<{ ok: T } | { failed: unknown }> {
  try {
    return { ok: await promise };
  } catch (failed) {
    return { failed };
  }
}

describe("engine.stop on scenes", () => {
  it("stop with an overlay over Town exits top first and releases the hold", async () => {
    const engine = await boot();
    const log: string[] = [];
    const infos: SceneExitInfo[] = [];
    const Hero = defineActor("SceneStopHero", Prefab, () => {
      onDestroy(() => void log.push("hero:destroyed"));
    });
    await engine.use(Hero._plugin);
    const Town = defineScene("Town", () => {
      const hero = useActor(Hero);
      onEnter(() => {
        hero.spawn();
      });
      onExit((info) => {
        log.push("Town:exit");
        infos.push(info);
      });
      onCleanup(() => void log.push("Town:cleanup"));
    });
    await startScenes(
      engine,
      manifestOf(Town, logged("Pause", log, { overlay: "modal" }, infos)),
      "Town",
    );
    await navigatorOf(engine).push("Pause");
    const held = engine.time.simulationPaused;

    await engine.stop();

    expect({ held, log, infos, paused: engine.time.simulationPaused }).toEqual({
      held: true,
      log: ["Pause:exit", "Pause:cleanup", "Town:exit", "Town:cleanup", "hero:destroyed"],
      infos: [
        { to: null, kept: false },
        { to: null, kept: false },
      ],
      paused: false,
    });
  });

  it("stop with Town asleep under House and a modal over House", async () => {
    const engine = await boot();
    const log: string[] = [];
    await startScenes(
      engine,
      manifestOf(
        logged("Town", log, { keepAlive: true }),
        logged("House", log),
        logged("Pause", log, { overlay: "modal" }),
      ),
      "Town",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("House");
    await navigator.push("Pause");
    log.splice(0);

    await engine.stop();

    expect({ log, paused: engine.time.simulationPaused }).toEqual({
      log: ["Pause:exit", "Pause:cleanup", "House:exit", "House:cleanup", "Town:cleanup"],
      paused: false,
    });
  });

  it("stop during a pending onEnter resolves stopped", async () => {
    const engine = await boot();
    const log: string[] = [];
    const entering = gate();
    const open = gate();
    const Next = defineScene("Next", () => {
      onEnter(async () => {
        entering.open();
        await open.promise;
      });
      onCleanup(() => void log.push("Next:cleanup"));
    });
    await startScenes(engine, manifestOf(logged("Town", log), Next), "Town");
    const navigator = navigatorOf(engine);
    const pending = navigator.replace("Next");
    await entering.promise;

    await engine.stop();
    open.open();
    const result = await pending;

    expect({ result, entering: navigator.current === "Next", log }).toEqual({
      result: { ok: false, reason: "stopped" },
      entering: false,
      log: ["Town:exit", "Town:cleanup", "Next:cleanup"],
    });
  });

  it("three cleanups with one throwing reject stop", async () => {
    const engine = await boot();
    const log: string[] = [];
    const failure = new Error("second boom");
    await startScenes(
      engine,
      manifestOf(
        defineScene("Town", () => {
          onCleanup(() => void log.push("first"));
          onCleanup(() => {
            log.push("second");
            throw failure;
          });
          onCleanup(() => void log.push("third"));
        }),
      ),
      "Town",
    );

    const outcome = await settled(engine.stop());

    expect({ log, outcome }).toEqual({
      log: ["third", "second", "first"],
      outcome: { failed: failure },
    });
  });

  it("a factory error wins and the cleanup error is reported once", async () => {
    const engine = await boot();
    const seen: GwenErrorPayload[] = [];
    engine.errors.on((event) => void seen.push(event));
    const factoryError = new Error("factory boom");
    const cleanupError = new Error("cleanup boom");
    const log: string[] = [];
    await startScenes(
      engine,
      manifestOf(
        logged("Town", log),
        defineScene("Bad", () => {
          onCleanup(() => {
            throw cleanupError;
          });
          throw factoryError;
        }),
      ),
      "Town",
    );
    const navigator = navigatorOf(engine);

    const outcome = await settled(navigator.replace("Bad"));

    expect({
      outcome,
      current: navigator.current,
      reports: seen
        .filter((event) => event.error === cleanupError)
        .map((event) => [event.source, event.context?.hook]),
    }).toEqual({
      outcome: { failed: factoryError },
      current: "Town",
      reports: [["scene:Bad", "scene:leave"]],
    });
  });

  it("stopping one engine releases only its own hold", async () => {
    const a = await boot();
    const b = await boot();
    const logA: string[] = [];
    const logB: string[] = [];
    for (const [engine, log] of [
      [a, logA],
      [b, logB],
    ] as const) {
      await startScenes(
        engine,
        manifestOf(logged("Level", log), logged("Pause", log, { overlay: "modal" })),
        "Level",
      );
      await navigatorOf(engine).push("Pause");
    }

    await a.stop();

    expect({
      a: { log: logA, paused: a.time.simulationPaused },
      b: { log: logB, paused: b.time.simulationPaused, stack: navigatorOf(b).stack },
    }).toEqual({
      a: { log: ["Pause:exit", "Pause:cleanup", "Level:exit", "Level:cleanup"], paused: false },
      b: { log: [], paused: true, stack: ["Level", "Pause"] },
    });
  });

  it("two throwing scenes reject stop with the top error", async () => {
    const engine = await boot();
    const pauseError = new Error("pause boom");
    const baseError = new Error("base boom");
    const failing = (name: string, error: Error, options?: { overlay: "modal" }): SceneFactory =>
      defineScene(
        name,
        () => {
          onCleanup(() => {
            throw error;
          });
        },
        options,
      );
    await startScenes(
      engine,
      manifestOf(failing("Base", baseError), failing("Pause", pauseError, { overlay: "modal" })),
      "Base",
    );
    await navigatorOf(engine).push("Pause");

    const outcome = await settled(engine.stop());

    expect(outcome).toEqual({ failed: pauseError });
  });

  it("stop with no scene entered resolves a pending first entry stopped", async () => {
    const empty = await boot();
    await startScenes(empty, manifestOf(defineScene("Idle", () => {})), undefined);
    const idle = await settled(empty.stop());

    const engine = await boot();
    const log: string[] = [];
    const entering = gate();
    const open = gate();
    await startScenes(
      engine,
      manifestOf(
        defineScene("First", () => {
          onEnter(async () => {
            entering.open();
            await open.promise;
          });
          onCleanup(() => void log.push("First:cleanup"));
        }),
      ),
      undefined,
    );
    const pending = navigatorOf(engine).replace("First");
    await entering.promise;

    const stopped = await settled(engine.stop());
    open.open();
    const result = await pending;

    expect({ idle, stopped, result, current: navigatorOf(engine).current, log }).toEqual({
      idle: { ok: undefined },
      stopped: { ok: undefined },
      result: { ok: false, reason: "stopped" },
      current: null,
      log: ["First:cleanup"],
    });
  });
});
