/** @file `scene:sleep` is a notification, not awaited; `onExit` tells that the scene is kept. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { SceneExitInfo } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onExit } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** An engine with a keepAlive `Town` and a `House`; `onSleep` is hooked on `scene:sleep` first. */
async function sleeper(onSleep: (name: string) => unknown) {
  const engine = await boot();
  const exits: SceneExitInfo[] = [];
  engine.hooks.hook("scene:sleep", onSleep);
  const Town = defineScene("Town", () => void onExit((info) => void exits.push(info)), {
    keepAlive: true,
  });
  await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
  return { engine, navigator: navigatorOf(engine), exits };
}

/** Let the macrotasks queued by an unawaited hook run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

describe("keepAlive sleep notification", () => {
  it("a never-settling scene:sleep listener does not block push", async () => {
    const heard: string[] = [];
    const { navigator } = await sleeper((name) => {
      heard.push(name);
      return new Promise<void>(() => {});
    });

    const pushed = await navigator.push("House");

    expect({ pushed: pushed.ok, heard }).toEqual({ pushed: true, heard: ["Town"] });
  });

  it("a throwing or rejecting scene:sleep listener is reported", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const reports: Record<string, { pushed: boolean; reported: string[] }> = {};
    try {
      const listeners: Record<string, (name: string) => unknown> = {
        throws: () => {
          throw new Error("sleep listener threw");
        },
        rejects: () => Promise.reject(new Error("sleep listener rejected")),
      };
      for (const [kind, listener] of Object.entries(listeners)) {
        const { engine, navigator } = await sleeper(listener);
        const reported: string[] = [];
        engine.errors.on((event) => void reported.push(event.message));
        const pushed = await navigator.push("House");
        await settle();
        reports[kind] = { pushed: pushed.ok, reported };
      }
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    expect({ reports, unhandled }).toEqual({
      reports: {
        throws: { pushed: true, reported: ["sleep listener threw"] },
        rejects: { pushed: true, reported: ["sleep listener rejected"] },
      },
      unhandled: [],
    });
  });

  it("onExit gets kept true on a push from a keepAlive scene", async () => {
    const { navigator, exits } = await sleeper(() => {});

    await navigator.push("House");

    expect(exits).toEqual([{ to: "House", kept: true }]);
  });
});
