import { afterEach, describe, expect, it } from "vitest";

import { definePlugin } from "@gwenjs/kit/plugin";
import { startScenes } from "../../src/bootstrap.js";
import { onCleanup, useHook } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { defineScene, useScenes } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";

const engines: GwenEngine[] = [];

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine();
  engines.push(engine);
  return engine;
}

afterEach(async () => {
  let failure: { error: unknown } | undefined;
  for (const engine of engines.splice(0)) {
    try {
      await engine.stop();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
});

/** The two scenes of a game: `${tag}Menu` (the main scene, empty) and `game`. */
function scenesFor(game: SceneFactory, tag: string): { menu: SceneFactory; game: SceneFactory } {
  return { menu: defineScene(`${tag}Menu`, () => {}), game };
}

/** Start `engine` on the menu, then go to `game`. Returns the navigator and the menu name. */
async function playGame(engine: GwenEngine, game: SceneFactory, tag: string) {
  const { menu } = scenesFor(game, tag);
  await startScenes(
    engine,
    (registry) => {
      registry.register(menu);
      registry.register(game);
    },
    menu.sceneName,
  );
  const nav = engine.run(() => useScenes());
  await nav.replace(game.sceneName);
  return { nav, menu: menu.sceneName };
}

describe("scene scope lifetime", () => {
  it("a scene-factory onCleanup runs once when the scene is left and not again at engine stop", async () => {
    const engine = await boot();
    const events: string[] = [];
    const game = defineScene("ScopeLifeLeaveGame", () => {
      onCleanup(() => {
        events.push("cleanup");
      });
    });

    const { nav, menu } = await playGame(engine, game, "ScopeLifeLeave");
    await nav.replace(menu);
    const afterLeave = [...events];
    await engine.stop();

    expect([afterLeave, events]).toEqual([["cleanup"], ["cleanup"]]);
  });

  it("engine stop runs every scene cleanup when one throws and rethrows the first error", async () => {
    const engine = await boot();
    const events: string[] = [];
    const game = defineScene("ScopeLifeThrowGame", () => {
      onCleanup(() => {
        events.push("first");
      });
      onCleanup(() => {
        events.push("second");
        throw new Error("scene cleanup failed");
      });
      onCleanup(() => {
        events.push("third");
      });
    });
    const { nav } = await playGame(engine, game, "ScopeLifeThrow");

    await expect(engine.stop()).rejects.toThrow("scene cleanup failed");

    expect(events).toEqual(["third", "second", "first"]);
    expect(engine.state).toBe("stopped");
    expect({ current: nav.current, history: nav.history }).toEqual({
      current: "ScopeLifeThrowGame",
      history: ["ScopeLifeThrowGame"],
    });
  });

  it("re-entering a scene builds a new scope: the cleanup runs on every leave", async () => {
    const engine = await boot();
    let leaves = 0;
    let cleanups = 0;
    const game = defineScene("ScopeLifeReenterGame", () => {
      useHook("scene:beforeLeave", (name) => {
        if (name === "ScopeLifeReenterGame") leaves += 1;
      });
      onCleanup(() => {
        cleanups += 1;
      });
    });

    const { nav, menu } = await playGame(engine, game, "ScopeLifeReenter");
    await nav.replace(menu);
    await nav.replace(game.sceneName);
    await nav.replace(menu);
    await engine.stop();

    expect({ leaves, cleanups }).toEqual({ leaves: 2, cleanups: 2 });
  });

  it("two engines with the same scene definition: stopping one engine runs only its own cleanup", async () => {
    const a = await boot();
    const b = await boot();
    const events: string[] = [];
    const game = defineScene("ScopeLifeTwoGame", () => {
      onCleanup(() => {
        events.push("cleanup");
      });
    });
    await playGame(a, game, "ScopeLifeTwo");
    await playGame(b, game, "ScopeLifeTwo");

    await b.stop();
    const afterB = [...events];
    await a.stop();

    expect([afterB, events]).toEqual([["cleanup"], ["cleanup", "cleanup"]]);
  });

  it("engine stop while the scene is active runs its cleanups last registered first", async () => {
    const engine = await boot();
    const events: string[] = [];
    const game = defineScene("ScopeLifeActiveGame", () => {
      onCleanup(() => {
        events.push("first");
      });
      onCleanup(() => {
        events.push("second");
      });
    });
    await playGame(engine, game, "ScopeLifeActive");

    await engine.stop();

    expect(events).toEqual(["second", "first"]);
  });

  it("engine stop runs scene cleanups before every plugin teardown", async () => {
    const engine = await boot();
    const events: string[] = [];
    const plugin = definePlugin(() => ({
      name: "ScopeLifeOrder",
      setup() {},
      teardown() {
        events.push("teardown");
      },
    }));
    await engine.use(plugin());
    const game = defineScene("ScopeLifeOrderGame", () => {
      onCleanup(() => {
        events.push("cleanup");
      });
    });
    await playGame(engine, game, "ScopeLifeOrder");

    await engine.stop();

    expect(events).toEqual(["cleanup", "teardown"]);
  });
});
