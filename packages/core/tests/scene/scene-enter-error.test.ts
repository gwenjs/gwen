import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { EngineErrorPayload } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { SceneEnginePlugin } from "../../src/scene/engine-plugin.js";
import { defineScene, onEnter, useScenes } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";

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

/** Start `engine` on `${tag}Menu` with `scenes` registered beside it. Returns the menu name. */
async function startOn(
  engine: GwenEngine,
  tag: string,
  ...scenes: SceneFactory[]
): Promise<string> {
  const menu = defineScene(`${tag}Menu`, () => {});
  await startScenes(
    engine,
    (registry) => {
      registry.register(menu);
      for (const scene of scenes) registry.register(scene);
    },
    menu.sceneName,
  );
  return menu.sceneName;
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
    await startOn(engine, "EnterErrSync", game);

    await engine.run(async () => {
      await useScenes()
        .replace(game.sceneName)
        .catch(() => {});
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
    await startOn(engine, "EnterErrAsync", game);

    await engine.run(async () => {
      await useScenes()
        .replace(game.sceneName)
        .catch(() => {});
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
    await startOn(engine, "EnterErrLog", game);

    const calls = await recordErrors(async () => {
      await engine.run(async () => {
        await useScenes()
          .replace(game.sceneName)
          .catch(() => {});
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
    const menu = await startOn(engine, "EnterErrClean", clean, bad, cleanAgain);

    const counts: number[] = [];
    await engine.run(async () => {
      const nav = useScenes();
      await nav.replace(clean.sceneName);
      counts.push(seen.length);
      await nav.replace(menu);
      await nav.replace(bad.sceneName).catch(() => {});
      counts.push(seen.length);
      await nav.replace(menu);
      await nav.replace(cleanAgain.sceneName);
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
    await startOn(first.engine, "EnterErrTwo", game);
    await startOn(second.engine, "EnterErrTwo", game);

    await first.engine.run(async () => {
      await useScenes()
        .replace(game.sceneName, { fail: true })
        .catch(() => {});
    });
    await second.engine.run(async () => {
      await useScenes().replace(game.sceneName, { fail: false });
    });

    expect([first.seen.length, second.seen.length]).toEqual([1, 0]);
  });

  it("send still rejects with the onEnter error and the previous scene stays current beside one engine:error", async () => {
    const { engine, seen } = await boot();
    const failure = new Error("boom");
    const game = defineScene("EnterErrReject", () => {
      onEnter(() => {
        throw failure;
      });
    });
    const menu = await startOn(engine, "EnterErrReject", game);

    const outcome = await engine.run(async () => {
      const nav = useScenes();
      const rejection = await nav.replace(game.sceneName).then(
        () => undefined,
        (error: unknown) => error,
      );
      return { rejection, current: nav.current };
    });

    expect({ rejection: outcome.rejection, current: outcome.current, events: seen.length }).toEqual(
      {
        rejection: failure,
        current: menu,
        events: 1,
      },
    );
  });
});
