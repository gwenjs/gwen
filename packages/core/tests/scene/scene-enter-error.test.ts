import { afterEach, describe, expect, it } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { EngineErrorPayload } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { SceneEnginePlugin } from "../../src/scene/engine-plugin.js";
import { defineScene, defineSceneRouter, onEnter, useSceneRouter } from "../../src/scene-entry.js";

const engines: GwenEngine[] = [];

async function boot(): Promise<{ engine: GwenEngine; seen: EngineErrorPayload[] }> {
  const engine = await createEngine();
  engines.push(engine);
  await engine.use(SceneEnginePlugin());
  const seen: EngineErrorPayload[] = [];
  engine.hooks.hook("engine:error", (payload) => {
    seen.push(payload);
  });
  return { engine, seen };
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

/** A two-scene router: `menu` (initial) and `game`, PLAY goes to `game`, BACK returns. */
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

/** Runs `body` while `console.error` records its arguments. Restores it in `finally`. */
async function recordErrors(body: () => Promise<void>): Promise<unknown[][]> {
  const calls: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    calls.push(args);
  };
  try {
    await body();
  } finally {
    console.error = original;
  }
  return calls;
}

describe("scene onEnter failure", () => {
  it("a sync throw in onEnter emits one engine:error naming the scene", async () => {
    const { engine, seen } = await boot();
    const failure = new Error("boom");
    const game = defineScene("EnterErrSync", () => {
      onEnter(() => {
        throw failure;
      });
    });
    const router = routerFor(game, "EnterErrSync");

    await engine.run(async () => {
      const nav = useSceneRouter(router);
      await nav.send("PLAY").catch(() => {});
    });

    expect(
      seen.map((e) => ({ source: e.source, code: e.code, cause: e.cause, level: e.level })),
    ).toEqual([
      {
        source: "scene:EnterErrSync",
        code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
        cause: failure,
        level: "error",
      },
    ]);
  });

  it("an async rejection in onEnter emits one engine:error naming the scene", async () => {
    const { engine, seen } = await boot();
    const failure = new Error("late boom");
    const game = defineScene("EnterErrAsync", () => {
      onEnter(async () => {
        await Promise.resolve();
        throw failure;
      });
    });
    const router = routerFor(game, "EnterErrAsync");

    await engine.run(async () => {
      const nav = useSceneRouter(router);
      await nav.send("PLAY").catch(() => {});
    });

    expect(seen.map((e) => [e.source, e.code, e.cause])).toEqual([
      ["scene:EnterErrAsync", CoreErrorCodes.PLUGIN_RUNTIME_ERROR, failure],
    ]);
  });

  it("a throw in onEnter writes a console error line", async () => {
    const { engine } = await boot();
    const game = defineScene("EnterErrLog", () => {
      onEnter(() => {
        throw new Error("boom");
      });
    });
    const router = routerFor(game, "EnterErrLog");

    const calls = await recordErrors(async () => {
      await engine.run(async () => {
        const nav = useSceneRouter(router);
        await nav.send("PLAY").catch(() => {});
      });
    });

    expect(calls.filter((args) => args.some((a) => String(a).includes("boom")))).toHaveLength(1);
  });

  it("an onEnter that does not throw emits no engine:error and adds none after a failure", async () => {
    const { engine, seen } = await boot();
    const clean = defineScene("EnterErrCleanA", () => {
      onEnter(() => {});
    });
    const bad = defineScene("EnterErrBad", () => {
      onEnter(() => {
        throw new Error("boom");
      });
    });
    const cleanAgain = defineScene("EnterErrCleanB", () => {
      onEnter(() => {});
    });
    const menu = defineScene("EnterErrCleanMenu", () => {});
    const router = defineSceneRouter({
      initial: "menu",
      routes: {
        menu: { scene: menu, on: { A: "clean", B: "bad", C: "again" } },
        clean: { scene: clean, on: { BACK: "menu" } },
        bad: { scene: bad, on: { BACK: "menu" } },
        again: { scene: cleanAgain, on: { BACK: "menu" } },
      },
    });

    const counts: number[] = [];
    await engine.run(async () => {
      const nav = useSceneRouter(router);
      await nav.send("A");
      counts.push(seen.length);
      await nav.send("BACK");
      await nav.send("B").catch(() => {});
      counts.push(seen.length);
      await nav.send("BACK");
      await nav.send("C");
      counts.push(seen.length);
    });

    expect(counts).toEqual([0, 1, 1]);
  });

  it("only the engine whose onEnter throws gets the engine:error", async () => {
    const first = await boot();
    const second = await boot();
    const game = defineScene("EnterErrTwo", () => {
      onEnter((params) => {
        if (params?.fail === true) throw new Error("boom");
      });
    });
    const router = routerFor(game, "EnterErrTwo");

    await first.engine.run(async () => {
      await useSceneRouter(router)
        .send("PLAY", { fail: true })
        .catch(() => {});
    });
    await second.engine.run(async () => {
      await useSceneRouter(router).send("PLAY", { fail: false });
    });

    expect([first.seen.length, second.seen.length]).toEqual([1, 0]);
  });

  it("send still rejects with the onEnter error and the target scene stays current beside one engine:error", async () => {
    const { engine, seen } = await boot();
    const failure = new Error("boom");
    const game = defineScene("EnterErrReject", () => {
      onEnter(() => {
        throw failure;
      });
    });
    const router = routerFor(game, "EnterErrReject");

    const outcome = await engine.run(async () => {
      const nav = useSceneRouter(router);
      const rejection = await nav.send("PLAY").then(
        () => undefined,
        (error: unknown) => error,
      );
      return { rejection, current: nav.current };
    });

    expect({ rejection: outcome.rejection, current: outcome.current, events: seen.length }).toEqual(
      {
        rejection: failure,
        current: "game",
        events: 1,
      },
    );
  });
});
