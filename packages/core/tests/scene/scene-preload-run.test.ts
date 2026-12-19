/** @file One preload per navigation, before the leave. Real engines through `startScenes` and the navigator. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { GwenEngine } from "../../src/index.js";
import { onCleanup } from "../../src/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, onExit, onPreload, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  boot,
  gate,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** What the hooks `scene:preload` and `scene:preload:progress` saw, as `from>to` and aggregates. */
function watch(engine: GwenEngine) {
  const fired: string[] = [];
  const progress: number[] = [];
  engine.hooks.hook("scene:preload", (event) => {
    fired.push(`${event.from}>${event.to}`);
  });
  engine.hooks.hook("scene:preload:progress", (payload) => void progress.push(payload.progress));
  return { fired, progress };
}

async function start(main: string | undefined, ...scenes: SceneFactory[]) {
  const engine = await boot();
  const seen = watch(engine);
  await startScenes(engine, manifestOf(...scenes), main);
  return { engine, navigator: navigatorOf(engine), ...seen };
}

describe("one preload per navigation", () => {
  it("first entry preloads once", async () => {
    const calls = { option: 0, factory: 0 };
    const Level = defineScene(
      "Level",
      () => {
        onPreload(() => void calls.factory++);
      },
      {
        preload: () => {
          calls.option++;
        },
      },
    );

    const { fired } = await start("Level", Level);

    expect({ fired, calls }).toEqual({
      fired: ["null>Level"],
      calls: { option: 1, factory: 1 },
    });
  });

  it("same-scene re-entry preloads after the exit", async () => {
    const log: string[] = [];
    const Level = defineScene("Level", () => {
      onExit(() => void log.push("level:exit"));
      onPreload(() => void log.push("level:preload"));
    });
    const { navigator, fired } = await start("Level", Level);
    fired.splice(0);
    log.splice(0);

    await navigator.replace("Level");

    expect({ fired, log }).toEqual({
      fired: ["Level>Level"],
      log: ["level:exit", "level:preload"],
    });
  });

  it("an overlay push preloads once", async () => {
    const preloads: string[] = [];
    const Menu = defineScene(
      "Menu",
      () => {
        onPreload(() => void preloads.push("Menu"));
      },
      { overlay: "modal" },
    );
    const { navigator, fired } = await start("Level", ...plainScenes("Level"), Menu);
    fired.splice(0);

    await navigator.push("Menu");

    expect({ fired, preloads, stack: navigator.stack }).toEqual({
      fired: ["Level>Menu"],
      preloads: ["Menu"],
      stack: ["Level", "Menu"],
    });
  });

  it("a failing overlay preload keeps the stack and the underlying scene", async () => {
    const failure = new Error("pause-boom");
    let enters = 0;
    const Game = defineScene("Game", () => {
      onEnter(() => void enters++);
    });
    const Pause = defineScene(
      "Pause",
      () => {
        onPreload(() => {
          throw failure;
        });
      },
      { overlay: "modal" },
    );
    const { navigator } = await start("Game", Game, ...plainScenes("Menu"), Pause);

    const thrown = await rejectionOf(navigator.push("Pause"));
    const stackAfterFailure = [...navigator.stack];
    await navigator.replace("Menu");
    await navigator.replace("Game");

    expect({ thrown, stackAfterFailure, enters, current: navigator.current }).toMatchObject({
      thrown: { code: CoreErrorCodes.SCENE_PRELOAD_FAILED, cause: failure },
      stackAfterFailure: ["Game"],
      enters: 2,
      current: "Game",
    });
  });

  it("back preloads once", async () => {
    const preloads: string[] = [];
    const Level = defineScene("Level", () => {
      onPreload((event) => {
        preloads.push(`${event.from}>${event.to}`);
      });
    });
    const { navigator, fired } = await start("Level", Level, ...plainScenes("Other"));

    await navigator.push("Other");
    await navigator.back();

    expect({ fired, preloads }).toEqual({
      fired: ["null>Level", "Level>Other", "Other>Level"],
      preloads: ["null>Level", "Other>Level"],
    });
  });

  it("the old scene ticks during the preload", async () => {
    const log: string[] = [];
    let ticks = 0;
    const reached = gate();
    const hold = gate();
    const Menu = defineScene("Menu", () => {
      useSystem(
        defineSystem("MenuTicks", () => {
          onUpdate(() => void ticks++);
        })(),
      );
      onExit(() => void log.push("menu:exit"));
    });
    const Game = defineScene("Game", () => {
      onPreload(async (event) => {
        log.push("game:preload:start");
        event.progress("level", 1, 2);
        reached.open();
        await hold.promise;
        event.progress("level", 2, 2);
        log.push("game:preload:end");
      });
      onEnter(() => void log.push("game:enter"));
    });
    const { engine, navigator, progress } = await start("Menu", Menu, Game);
    progress.splice(0);

    const moving = navigator.replace("Game");
    await Promise.race([reached.promise, moving]);
    const before = ticks;
    await engine.advance(1 / 60);
    const during = { current: navigator.current, ticks: ticks - before, progress: [...progress] };
    hold.open();
    await moving;

    expect({ during, progress, log }).toEqual({
      during: { current: "Menu", ticks: 1, progress: [0, 0.5] },
      progress: [0, 0.5, 1],
      log: ["game:preload:start", "game:preload:end", "menu:exit", "game:enter"],
    });
  });

  it("a failing preload keeps the old scene, warns", async () => {
    const log: string[] = [];
    const failure = new Error("no network");
    const Menu = defineScene("Menu", () => {
      onExit(() => void log.push("menu:exit"));
    });
    const Game = defineScene("Game", () => {
      onPreload(() => {
        throw failure;
      });
    });
    const { engine, navigator, progress } = await start("Menu", Menu, Game);
    progress.splice(0);
    const warnings: unknown[] = [];
    engine.errors.on((event) => {
      if (event.level === "warning") warnings.push(event);
    });

    const thrown = await rejectionOf(navigator.replace("Game"));

    expect({ thrown, current: navigator.current, log, progress, warnings }).toMatchObject({
      thrown: { code: CoreErrorCodes.SCENE_PRELOAD_FAILED, cause: failure },
      current: "Menu",
      log: [],
      progress: [0],
      warnings: [
        {
          level: "warning",
          code: CoreErrorCodes.SCENE_PRELOAD_FAILED,
          message: expect.stringContaining("Game"),
          source: "scene:Game",
          context: { frame: engine.frameCount, from: "Menu", to: "Game" },
        },
      ],
    });
    expect(warnings).toHaveLength(1);
  });

  it("a failing same-scene preload rolls back", async () => {
    const failure = new Error("disk full");
    const state = { fail: false, preloads: 0, exits: 0 };
    const levels: unknown[] = [];
    const Level = defineScene("Level", () => {
      onPreload(() => {
        state.preloads++;
        if (state.fail) throw failure;
      });
      onEnter((params) => void levels.push(params?.level));
      onExit(() => void state.exits++);
    });
    const { engine, navigator } = await start(undefined, Level);
    await navigator.replace("Level", { level: 1 });
    state.fail = true;

    const thrown = await rejectionOf(navigator.replace("Level", { level: 99 }));

    expect({
      thrown,
      levels,
      state,
      current: navigator.current,
      holds: [...engine.time.simulationHoldReasons],
    }).toMatchObject({
      thrown: { code: CoreErrorCodes.SCENE_PRELOAD_FAILED, cause: failure },
      levels: [1, 1],
      state: { preloads: 2, exits: 1 },
      current: "Level",
      holds: [],
    });
  });

  it("a replace during a slow preload supersedes it", async () => {
    const cleanups: string[] = [];
    const reached = gate();
    const hold = gate();
    const Game = defineScene("Game", () => {
      onCleanup(() => void cleanups.push("Game"));
      onPreload(async () => {
        reached.open();
        await hold.promise;
      });
    });
    const { navigator } = await start("Menu", ...plainScenes("Menu", "Other"), Game);

    const first = navigator.replace("Game");
    await Promise.race([reached.promise, first]);
    const second = navigator.replace("Other");
    hold.open();
    const firstResult = await first;
    const cleanedWhenFirstSettled = [...cleanups];
    const secondResult = await second;

    expect({
      firstResult,
      cleanedWhenFirstSettled,
      cleanups,
      secondResult,
      current: navigator.current,
    }).toEqual({
      firstResult: { ok: false, reason: "superseded" },
      cleanedWhenFirstSettled: ["Game"],
      cleanups: ["Game"],
      secondResult: { ok: true, scene: "Other", from: "Menu" },
      current: "Other",
    });
  });

  it("a preload pending at stop resolves stopped", async () => {
    const log: string[] = [];
    const reached = gate();
    const hold = gate();
    const Menu = defineScene("Menu", () => {
      onExit(() => void log.push("menu:exit"));
    });
    const Game = defineScene("Game", () => {
      onCleanup(() => void log.push("game:cleanup"));
      onPreload(async () => {
        reached.open();
        await hold.promise;
      });
      onEnter(() => void log.push("game:enter"));
    });
    const { engine, navigator } = await start("Menu", Menu, Game);

    const moving = navigator.replace("Game");
    await Promise.race([reached.promise, moving]);
    const stopping = engine.stop();
    hold.open();
    await stopping;

    // `engine.stop()` ends the live instances last created first: the order is not the contract.
    expect({ result: await moving, log: [...log].sort() }).toEqual({
      result: { ok: false, reason: "stopped" },
      log: ["game:cleanup", "menu:exit"],
    });
  });
  it("a failed leave destroys the built target", async () => {
    const cleanups: string[] = [];
    const failure = new Error("leave refused");
    const Game = defineScene("Game", () => {
      onCleanup(() => void cleanups.push("Game"));
    });
    const { engine, navigator } = await start("Menu", ...plainScenes("Menu"), Game);
    engine.hooks.hook("scene:beforeLeave", () => {
      throw failure;
    });

    const thrown = await rejectionOf(navigator.replace("Game"));

    expect({ thrown, cleanups }).toEqual({ thrown: failure, cleanups: ["Game"] });
  });

  it("a failing replace preload names replace", async () => {
    const Game = defineScene("Game", () => {
      onPreload(() => {
        throw new Error("no network");
      });
    });
    const { navigator } = await start("Menu", ...plainScenes("Menu"), Game);

    const thrown = await rejectionOf(navigator.replace("Game"));

    expect(thrown).toMatchObject({
      code: CoreErrorCodes.SCENE_PRELOAD_FAILED,
      composable: "replace",
      message: expect.stringMatching(/^\[replace\(\)\] Preload of scene "Game" failed\./),
    });
  });

  it("a failing same-scene replace preload names replace", async () => {
    const state = { fail: false };
    const Level = defineScene("Level", () => {
      onPreload(() => {
        if (state.fail) throw new Error("disk full");
      });
    });
    const { navigator } = await start("Level", Level);
    state.fail = true;

    const thrown = await rejectionOf(navigator.replace("Level"));

    expect(thrown).toMatchObject({
      code: CoreErrorCodes.SCENE_PRELOAD_FAILED,
      composable: "replace",
      message: expect.stringMatching(/^\[replace\(\)\] Preload of scene "Level" failed\./),
    });
  });

  it("a failing overlay push preload names push", async () => {
    const Pause = defineScene(
      "Pause",
      () => {
        onPreload(() => {
          throw new Error("pause-boom");
        });
      },
      { overlay: "modal" },
    );
    const { navigator } = await start("Game", ...plainScenes("Game"), Pause);

    const thrown = await rejectionOf(navigator.push("Pause"));

    expect(thrown).toMatchObject({
      code: CoreErrorCodes.SCENE_PRELOAD_FAILED,
      composable: "push",
      message: expect.stringMatching(/^\[push\(\)\] Preload of scene "Pause" failed\./),
    });
  });

  it("a first scene preload failure names none, a later replace names replace", async () => {
    const Level = defineScene("Level", () => {
      onPreload(() => {
        throw new Error("boom");
      });
    });
    const engine = await boot();

    const thrown = await rejectionOf(startScenes(engine, manifestOf(Level), "Level"));

    expect(thrown).toMatchObject({
      code: CoreErrorCodes.SCENE_PRELOAD_FAILED,
      composable: undefined,
      message: expect.stringMatching(/^\[GWEN\] Preload of scene "Level" failed\./),
    });

    const started = await start("Menu", ...plainScenes("Menu"), Level);
    const later = await rejectionOf(started.navigator.replace("Level"));

    expect(later).toMatchObject({
      code: CoreErrorCodes.SCENE_PRELOAD_FAILED,
      composable: "replace",
    });
  });
});
