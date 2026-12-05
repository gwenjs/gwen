import { afterEach, describe, expect, it } from "vitest";

import { definePlugin } from "@gwenjs/kit/plugin";
import { onCleanup, useHook } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { defineScene, defineSceneRouter, useSceneRouter } from "../../src/scene/index.js";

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

/** A two-scene router: `menu` (initial) and `game`, with PLAY and BACK between them. */
function routerFor(game: ReturnType<typeof defineScene>, tag: string) {
  const menu = defineScene(`${tag}Menu`, () => {});
  return defineSceneRouter({
    initial: "menu",
    routes: {
      menu: { scene: menu, on: { PLAY: "game" } },
      game: { scene: game, on: { BACK: "menu" } },
    },
  });
}

describe("scene scope lifetime", () => {
  it("a scene-factory onCleanup does not run when the router leaves the scene and runs once at engine stop", async () => {
    const engine = await boot();
    const events: string[] = [];
    const game = defineScene("ScopeLifeLeaveGame", () => {
      onCleanup(() => {
        events.push("cleanup");
      });
    });
    const router = routerFor(game, "ScopeLifeLeave");

    await engine.run(async () => {
      const nav = useSceneRouter(router);
      await nav.send("PLAY");
      await nav.send("BACK");
    });
    const afterLeave = [...events];
    await engine.stop();

    expect([afterLeave, events]).toEqual([[], ["cleanup"]]);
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
    const router = routerFor(game, "ScopeLifeThrow");
    const nav = await engine.run(async () => {
      const handle = useSceneRouter(router);
      await handle.send("PLAY");
      return handle;
    });

    await expect(engine.stop()).rejects.toThrow("scene cleanup failed");

    expect(events).toEqual(["third", "second", "first"]);
    expect(engine.state).toBe("stopped");
    expect(nav.current).toBe("game");
  });

  it("re-entering a scene keeps its scope: a factory hook fires on every leave and the cleanup runs once at stop", async () => {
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
    const router = routerFor(game, "ScopeLifeReenter");

    await engine.run(async () => {
      const nav = useSceneRouter(router);
      await nav.send("PLAY");
      await nav.send("BACK");
      await nav.send("PLAY");
      await nav.send("BACK");
    });
    await engine.stop();

    expect({ leaves, cleanups }).toEqual({ leaves: 2, cleanups: 1 });
  });

  it("two engines with the same scene definition: stopping one engine runs only the cleanup of the engine that ran the factory", async () => {
    const a = await boot();
    const b = await boot();
    const events: string[] = [];
    const game = defineScene("ScopeLifeTwoGame", () => {
      onCleanup(() => {
        events.push("cleanup");
      });
    });
    const router = routerFor(game, "ScopeLifeTwo");
    for (const engine of [a, b]) {
      await engine.run(async () => {
        await useSceneRouter(router).send("PLAY");
      });
    }

    await b.stop();
    const afterB = [...events];
    await a.stop();

    expect([afterB, events]).toEqual([[], ["cleanup"]]);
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
    const router = routerFor(game, "ScopeLifeActive");
    await engine.run(async () => {
      await useSceneRouter(router).send("PLAY");
    });

    await engine.stop();

    expect(events).toEqual(["second", "first"]);
  });

  it("engine stop runs scene cleanups after every plugin teardown", async () => {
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
    const router = routerFor(game, "ScopeLifeOrder");
    await engine.run(async () => {
      await useSceneRouter(router).send("PLAY");
    });

    await engine.stop();

    expect(events).toEqual(["teardown", "cleanup"]);
  });
});
