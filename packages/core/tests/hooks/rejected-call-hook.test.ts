import { describe, expect, it } from "vitest";

import { CoreErrorCodes, emit } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { startScenes } from "../../src/bootstrap.js";
import { SceneEnginePlugin } from "../../src/scene/engine-plugin.js";
import { defineScene, useScenes } from "../../src/scene-entry.js";
import type { GwenErrorPayload } from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "reject-hook:ping": () => void;
  }
}

function trackRejections(): { unhandled: unknown[]; stop: () => void } {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  return {
    unhandled,
    stop: () => {
      process.off("unhandledRejection", onUnhandled);
    },
  };
}

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe("rejected callHook sites", () => {
  it("a rejected scene:leave rejects replace() and puts nothing on the error bus", async () => {
    const tracked = trackRejections();
    const engine = await createEngine();
    await engine.use(SceneEnginePlugin());
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => {
      events.push(event);
    });
    const menu = defineScene("LeaveMenu", () => {});
    const game = defineScene("LeaveGame", () => {});
    await startScenes(
      engine,
      (registry) => {
        registry.register(menu);
        registry.register(game);
      },
      menu.sceneName,
    );
    engine.hooks.hook("scene:leave", () => Promise.reject(new Error("scene leave failed")));

    try {
      let failure: unknown;
      await engine.run(async () => {
        try {
          await useScenes().replace(game.sceneName);
        } catch (error) {
          failure = error;
        }
      });
      await flush();
      expect(failure).toBeInstanceOf(Error);
      expect(failure instanceof Error ? failure.message : "").toBe("scene leave failed");
      expect(events.find((event) => event.message === "scene leave failed")).toBeUndefined();
      expect(engine.isolated()).toEqual([]);
      expect(tracked.unhandled).toEqual([]);
    } finally {
      tracked.stop();
      await engine.stop();
    }
  });

  it("a rejected scene:leave rejects back() and removes the overlay from the stack", async () => {
    const tracked = trackRejections();
    const engine = await createEngine();
    await engine.use(SceneEnginePlugin());
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => {
      events.push(event);
    });
    const game = defineScene("OverlayGame", () => {});
    const pause = defineScene("OverlayPause", () => {}, { overlay: "modal" });
    await startScenes(
      engine,
      (registry) => {
        registry.register(game);
        registry.register(pause);
      },
      game.sceneName,
    );

    try {
      let failure: unknown;
      let opened: readonly string[] = [];
      await engine.run(async () => {
        const nav = useScenes();
        await nav.push(pause.sceneName);
        opened = [...nav.stack];
        engine.hooks.hook("scene:leave", () => Promise.reject(new Error("overlay leave failed")));
        try {
          await nav.back();
        } catch (error) {
          failure = error;
        }
        expect(nav.stack).toEqual([game.sceneName]);
      });
      await flush();
      expect(opened).toEqual([game.sceneName, pause.sceneName]);
      expect(failure).toBeInstanceOf(Error);
      expect(failure instanceof Error ? failure.message : "").toBe("overlay leave failed");
      expect(events.find((event) => event.message === "overlay leave failed")).toBeUndefined();
      expect(engine.isolated()).toEqual([]);
      expect(tracked.unhandled).toEqual([]);
    } finally {
      tracked.stop();
      await engine.stop();
    }
  });

  it("puts a rejected emit handler on the error bus", async () => {
    const tracked = trackRejections();
    const engine = await createEngine();
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => {
      events.push(event);
    });
    engine.hooks.hook("reject-hook:ping", () => Promise.reject(new Error("emit hook failed")));

    try {
      engine.run(() => {
        emit("reject-hook:ping");
      });
      await flush();
      const hit = events.find((event) => event.message === "emit hook failed");
      expect(hit).toMatchObject({
        level: "error",
        code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
        source: "emit",
        context: { hook: "reject-hook:ping" },
      });
      expect(hit?.target).toBeUndefined();
      expect(engine.isolated()).toEqual([]);
      expect(tracked.unhandled).toEqual([]);
    } finally {
      tracked.stop();
      await engine.stop();
    }
  });
});
