import { describe, expect, it } from "vitest";

import { CoreErrorCodes, emit } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { startScenes } from "../../src/bootstrap.js";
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
  it("a rejected scene:leave does not fail replace(): one error on the bus", async () => {
    const tracked = trackRejections();
    const engine = await createEngine();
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
      let result: unknown;
      await engine.run(async () => {
        result = await useScenes().replace(game.sceneName);
      });
      await flush();
      expect({
        result,
        bus: events
          .filter((event) => event.message === "scene leave failed")
          .map((event) => [event.code, event.context?.hook]),
        isolated: engine.isolated(),
        unhandled: tracked.unhandled,
      }).toEqual({
        result: { ok: true, scene: game.sceneName, from: menu.sceneName },
        bus: [[CoreErrorCodes.PLUGIN_RUNTIME_ERROR, "scene:leave"]],
        isolated: [],
        unhandled: [],
      });
    } finally {
      tracked.stop();
      await engine.stop();
    }
  });

  it("rejected scene:leave does not fail back()", async () => {
    const tracked = trackRejections();
    const engine = await createEngine();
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
      let opened: readonly string[] = [];
      let result: unknown;
      let stack: readonly string[] = [];
      await engine.run(async () => {
        const nav = useScenes();
        await nav.push(pause.sceneName);
        opened = [...nav.stack];
        engine.hooks.hook("scene:leave", () => Promise.reject(new Error("overlay leave failed")));
        result = await nav.back();
        stack = [...nav.stack];
      });
      await flush();
      expect({
        opened,
        result,
        stack,
        bus: events
          .filter((event) => event.message === "overlay leave failed")
          .map((event) => [event.code, event.context?.hook]),
        isolated: engine.isolated(),
        unhandled: tracked.unhandled,
      }).toEqual({
        opened: [game.sceneName, pause.sceneName],
        result: { ok: true, scene: game.sceneName, from: pause.sceneName },
        stack: [game.sceneName],
        bus: [[CoreErrorCodes.PLUGIN_RUNTIME_ERROR, "scene:leave"]],
        isolated: [],
        unhandled: [],
      });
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
