/** @file Overlay scenes against the flag `__GWEN_SCENE_STACK__`, read once at module load: each test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** What a rejection or a throw carries: its code and a message that names the feature. */
const disabled = {
  code: CoreErrorCodes.FEATURE_DISABLED,
  message: expect.stringContaining("sceneStack"),
};

describe("overlay scenes and the sceneStack flag", () => {
  it("flag off refuses overlays, push and close", async () => {
    // An overlay cannot be defined with the flag off: define it while the flag is on.
    vi.resetModules();
    const Pause = (await import("../../src/scene-entry.js")).defineScene("Pause", () => {}, {
      overlay: "modal",
    });
    vi.stubGlobal("__GWEN_SCENE_STACK__", false);
    vi.resetModules();
    const { startScenes } = await import("../../src/bootstrap.js");
    const { createEngine } = await import("../../src/node.js");
    const { defineScene } = await import("../../src/scene-entry.js");
    const engine = await createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    const A = defineScene("A", () => {});
    await startScenes(
      engine,
      (registry) => {
        registry.register(A);
        registry.register(Pause);
      },
      "A",
    );
    const navigator = engine.inject("scenes");

    const thrown = (() => {
      try {
        defineScene("P", () => {}, { overlay: "modal" });
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    const pushed = await navigator.push("Pause").catch((error: unknown) => error);
    const closed = await navigator.close("Pause").catch((error: unknown) => error);

    expect({ thrown, pushed, closed }).toMatchObject({
      thrown: disabled,
      pushed: disabled,
      closed: disabled,
    });
  });
});
